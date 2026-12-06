// LSP: language servers from Rust (src-tauri/src/lsp.rs) + the client built into Monaco (monaco.lsp).
//
// The Monaco client is made for one server per page, so our transport "patches" it:
//   • initialize: adds the project root (the client sends rootUri: null, and rust-analyzer is blind without it);
//   • didOpen/didChange/didClose: a server only gets files in its languages and only from disk (not git diffs);
//   • URIs: the client lowercases them — on Linux that's a different file, so we restore the real one.
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { t } from "../i18n";
import { reactive } from "vue";
import { monaco } from "./monaco";

type Transport = ConstructorParameters<typeof monaco.lsp.MonacoLspClient>[0];
type Message = Parameters<Transport["send"]>[0];
type Listener = Parameters<Transport["setListener"]>[0];

export interface ServerInfo {
  id: string;
  name: string;
  /** Monaco language ids (for extension servers already mapped from Zed language names, see resolveLanguages) */
  languages: string[];
  /** Monaco language id → LSP languageId ("vue-js" → "vue") */
  languageIds: Record<string, string>;
  install: string;
  /** full path, "npm" (we install it) or "extension"; null — unavailable */
  path: string | null;
  /** Zed extension id, if the server comes from one */
  extension: string | null;
  /** languages extensions added to the server (vtsls + the Vue plugin → "vue.js") */
  extraLanguages: string[];
}

/** What lsp_start returns */
interface Started {
  id: number;
  initializationOptions: unknown;
  workspaceConfiguration: Record<string, unknown> | null;
}

export type ServerStatus = "starting" | "running" | "stopped";

/** For the status bar: what's up with the server for the current file's language */
export const lspState = reactive({
  servers: [] as ServerInfo[],
  status: {} as Record<string, { status: ServerStatus; message?: string }>,
});

// ───── URI mapping ─────

/** the model's real URI for a "lowercased" URI from the Monaco client */
function realUri(uri: string): string {
  const lower = uri.toLowerCase();
  const m = monaco.editor.getModels().find((x) => x.uri.toString(true).toLowerCase() === lower);
  return (m?.uri ?? monaco.Uri.parse(uri)).toString();
}

/** Walk a message and rewrite all file:// strings */
function mapUris(value: unknown, f: (uri: string) => string): unknown {
  if (typeof value === "string") return value.startsWith("file://") ? f(value) : value;
  if (Array.isArray(value)) return value.map((v) => mapUris(v, f));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = mapUris(v, f);
    return out;
  }
  return value;
}

// ───── diagnostics → markers ─────

interface LspDiagnostic {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  severity?: number;
  code?: string | number;
  codeDescription?: { href: string };
  source?: string;
  message: string;
  tags?: number[];
}

const SEVERITY: Record<number, monaco.MarkerSeverity> = {
  1: monaco.MarkerSeverity.Error,
  2: monaco.MarkerSeverity.Warning,
  3: monaco.MarkerSeverity.Info,
  4: monaco.MarkerSeverity.Hint,
};

function toMarker(d: LspDiagnostic): monaco.editor.IMarkerData {
  return {
    severity: SEVERITY[d.severity ?? 1] ?? monaco.MarkerSeverity.Error,
    message: d.message,
    source: d.source,
    code:
      d.code == null
        ? undefined
        : d.codeDescription
          ? { value: String(d.code), target: monaco.Uri.parse(d.codeDescription.href) }
          : String(d.code),
    // LSP and Monaco tags match: 1 — unnecessary, 2 — deprecated
    tags: d.tags?.filter((x) => x === 1 || x === 2),
    startLineNumber: d.range.start.line + 1,
    startColumn: d.range.start.character + 1,
    endLineNumber: d.range.end.line + 1,
    endColumn: d.range.end.character + 1,
  };
}

// ───── transport ─────

class TauriTransport implements Transport {
  private listener: Listener;
  private queue: Message[] = [];
  /** files that don't belong to this server (lowercased, as the client sends them) */
  private ignored = new Set<string>();
  /**
   * We collect diagnostics ourselves, not through the Monaco client: it puts push and pull under one
   * marker "owner" (so they overwrite each other), doesn't answer workspace/diagnostic/refresh
   * and doesn't send didSave — which is exactly what makes rust-analyzer run cargo check.
   */
  private open = new Map<string, monaco.editor.ITextModel>(); // real URI → model
  private pull = false;
  private closed = false;
  private pullTimers = new Map<string, number>();
  /** our own requests to the server (the Monaco client doesn't know about them): id → response handler */
  private requests = new Map<string, (result: any, error?: { message: string }) => void>();
  private nextRequest = 0;
  private get pushOwner() {
    return `lsp:${this.server.id}`;
  }
  private get pullOwner() {
    return `lsp:${this.server.id}:pull`;
  }
  private stateListeners = new Set<(s: { state: "open" }) => void>();
  readonly state = {
    value: { state: "open" as const },
    onChange: (l: (s: { state: "open" }) => void) => {
      this.stateListeners.add(l);
      return { dispose: () => this.stateListeners.delete(l) };
    },
  } as unknown as Transport["state"];

  constructor(
    private id: number,
    readonly server: ServerInfo,
    private root: string,
    private started: Started,
  ) {}

  /** A request from us (not from the Monaco client) */
  request<T = any>(method: string, params: unknown): Promise<T> {
    const id = `tornos-${++this.nextRequest}`;
    return new Promise((resolve, reject) => {
      this.requests.set(id, (result, error) => (error ? reject(new Error(error.message)) : resolve(result)));
      this.raw({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: unknown) {
    this.raw({ jsonrpc: "2.0", method, params });
  }

  /** A settings section by the path "a.b.c" (workspace/configuration) */
  private configSection(section?: string): unknown {
    let v: unknown = this.started.workspaceConfiguration ?? null;
    if (!section) return v;
    for (const key of section.split(".")) {
      v = v && typeof v === "object" ? (v as Record<string, unknown>)[key] : undefined;
    }
    return v ?? null;
  }

  private outgoing(msg: Message): Message | null {
    const m = msg as { method?: string; params?: Record<string, any> };
    const p = m.params;

    // after initialized the server waits for settings (that's how vtsls, for example, learns about the Vue plugin)
    if (m.method === "initialized" && this.started.workspaceConfiguration) {
      queueMicrotask(() => this.notify("workspace/didChangeConfiguration", { settings: this.started.workspaceConfiguration }));
    }

    if (m.method === "initialize" && p) {
      const rootUri = monaco.Uri.file(this.root).toString();
      p.processId = null;
      p.rootUri = rootUri;
      p.rootPath = this.root;
      p.workspaceFolders = [{ uri: rootUri, name: this.root.split("/").pop() }];
      p.clientInfo = { name: "Warm Smoke Tornos" };
      if (this.started.initializationOptions != null) p.initializationOptions = this.started.initializationOptions;
      // configuration: we answer workspace/configuration (configSection). Without this flag
      // vtsls doesn't ask for settings and doesn't see the Vue plugin — .vue files are foreign to it.
      p.capabilities = {
        ...p.capabilities,
        workspace: { ...p.capabilities?.workspace, workspaceFolders: true, configuration: true },
      };
    }

    const doc = p?.textDocument as { uri?: string; languageId?: string } | undefined;
    if (m.method?.startsWith("textDocument/did") && doc?.uri) {
      const key = doc.uri.toLowerCase();
      if (m.method === "textDocument/didOpen") {
        const mine = doc.uri.startsWith("file://") && this.server.languages.includes(doc.languageId ?? "");
        if (!mine) {
          this.ignored.add(key);
          return null;
        }
        this.ignored.delete(key);
        // Monaco language → the languageId the server expects ("vue-js" → "vue")
        const lspId = this.server.languageIds[doc.languageId ?? ""];
        if (lspId) doc.languageId = lspId;
      } else if (this.ignored.has(key)) {
        if (m.method === "textDocument/didClose") this.ignored.delete(key);
        return null;
      }
    }

    const out = mapUris(msg, realUri) as Message;
    const uri = (out as { params?: { textDocument?: { uri?: string } } }).params?.textDocument?.uri;
    if (uri && m.method === "textDocument/didOpen") {
      const model = monaco.editor.getModels().find((x) => x.uri.toString() === uri);
      if (model) this.open.set(uri, model);
      this.schedulePull(uri, 50);
    } else if (uri && m.method === "textDocument/didChange") {
      this.schedulePull(uri, 400);
    } else if (uri && m.method === "textDocument/didClose") {
      this.forget(uri);
    }
    return out;
  }

  private incoming(msg: Message): Message | null {
    const m = msg as {
      id?: number | string;
      method?: string;
      params?: { uri?: string; diagnostics?: LspDiagnostic[]; registrations?: { method: string }[] };
      result?: { capabilities?: { diagnosticProvider?: unknown }; kind?: string; items?: LspDiagnostic[] };
    };

    // a response to our own request — the client doesn't know about it
    if (m.id != null && !m.method && this.requests.has(String(m.id))) {
      const done = this.requests.get(String(m.id))!;
      this.requests.delete(String(m.id));
      done(m.result, (m as { error?: { message: string } }).error);
      return null;
    }

    // settings: the Monaco client doesn't answer workspace/configuration — we do
    if (m.method === "workspace/configuration" && m.id != null) {
      const items = (m.params as { items?: { section?: string }[] } | undefined)?.items ?? [];
      this.raw({ jsonrpc: "2.0", id: m.id, result: items.map((i) => this.configSection(i.section)) });
      return null;
    }

    // Vue (and similar): the server asks the TS server to run a tsserver request — forward it to vtsls
    if (m.method === "tsserver/request") {
      const raw = m.params as unknown as unknown[];
      const [reqId, command, args] = (Array.isArray(raw?.[0]) ? raw[0] : raw) as [number, string, unknown];
      forwardTsserver(command, args)
        .then((body) => this.notify("tsserver/response", [[reqId, body]]))
        .catch(() => this.notify("tsserver/response", [[reqId, undefined]]));
      return null;
    }

    // the initialize response
    const caps = m.id != null && !m.method ? (m.result?.capabilities as Record<string, unknown> | undefined) : undefined;
    if (caps) {
      // highlighting is done by tree-sitter (the same for all languages and themes); server semantic tokens
      // would override it, and on .vue two servers would fight over it
      delete caps.semanticTokensProvider;
      // hide pull diagnostics from the client, do them ourselves
      if (caps.diagnosticProvider) {
        this.pull = true;
        delete caps.diagnosticProvider;
        for (const uri of this.open.keys()) this.schedulePull(uri, 0);
      }
      // The client registers server capabilities without a documentSelector — i.e. for ALL languages: then the TS server
      // takes over highlighting and completion in .vue, .rs… Limit every capability to the server's languages.
      for (const [key, value] of Object.entries(caps)) {
        if (!key.endsWith("Provider") || key === "workspaceSymbolProvider" || key === "executeCommandProvider") continue;
        if (!value) continue;
        caps[key] = { ...(typeof value === "object" ? value : {}), documentSelector: this.selector() };
      }
    }
    if (m.method === "client/registerCapability" && m.params?.registrations) {
      const before = m.params.registrations.length;
      m.params.registrations = m.params.registrations.filter((r) => r.method !== "textDocument/diagnostic");
      m.params.registrations = m.params.registrations.filter((r) => r.method !== "textDocument/semanticTokens");
      if (m.params.registrations.length !== before) {
        this.pull = true;
        for (const uri of this.open.keys()) this.schedulePull(uri, 0);
      }
      // the same for dynamic registrations without a selector
      for (const r of m.params.registrations as { method: string; registerOptions?: { documentSelector?: unknown } }[]) {
        if (!r.method.startsWith("textDocument/")) continue;
        if (!r.registerOptions?.documentSelector) r.registerOptions = { ...r.registerOptions, documentSelector: this.selector() };
      }
    }

    // the server asks to re-pull diagnostics (rust-analyzer — once the project is loaded or cargo check is done)
    if (m.method === "workspace/diagnostic/refresh" && m.id != null) {
      this.raw({ jsonrpc: "2.0", id: m.id, result: null });
      for (const uri of this.open.keys()) this.schedulePull(uri, 0);
      return null;
    }

    if (m.method === "textDocument/publishDiagnostics" && m.params?.uri) {
      // files not open in the editor are skipped for now: Problems only shows open ones
      const model = this.modelFor(m.params.uri);
      if (model) monaco.editor.setModelMarkers(model, this.pushOwner, (m.params.diagnostics ?? []).map(toMarker));
      return null;
    }

    // the client looks models up by the decoded URI
    return mapUris(msg, (u) => monaco.Uri.parse(u).toString(true)) as Message;
  }

  private selector() {
    return this.server.languages.map((language) => ({ language, scheme: "file" }));
  }

  private modelFor(uri: string) {
    const key = monaco.Uri.parse(uri).toString();
    return this.open.get(key) ?? monaco.editor.getModels().find((x) => x.uri.toString() === key);
  }

  private schedulePull(uri: string, delay: number) {
    if (!this.pull || !this.open.has(uri)) return;
    clearTimeout(this.pullTimers.get(uri));
    this.pullTimers.set(
      uri,
      window.setTimeout(() => {
        this.pullTimers.delete(uri);
        if (!this.open.has(uri)) return;
        this.request<{ kind?: string; items?: LspDiagnostic[] }>("textDocument/diagnostic", { textDocument: { uri } })
          .then((r) => {
            const model = this.open.get(uri);
            if (model && !model.isDisposed() && r?.kind === "full") {
              monaco.editor.setModelMarkers(model, this.pullOwner, (r.items ?? []).map(toMarker));
            }
          })
          .catch(() => {});
      }, delay),
    );
  }

  private forget(uri: string) {
    clearTimeout(this.pullTimers.get(uri));
    this.pullTimers.delete(uri);
    const model = this.open.get(uri);
    this.open.delete(uri);
    if (model) {
      monaco.editor.setModelMarkers(model, this.pushOwner, []);
      monaco.editor.setModelMarkers(model, this.pullOwner, []);
    }
  }

  /** A file was saved: didSave (rust-analyzer runs cargo check) and fresh diagnostics. */
  saved(model: monaco.editor.ITextModel) {
    const uri = model.uri.toString();
    if (!this.open.has(uri)) return;
    this.raw({ jsonrpc: "2.0", method: "textDocument/didSave", params: { textDocument: { uri } } });
    this.schedulePull(uri, 0);
  }

  /** The server stopped — its markers are stale now. */
  dispose() {
    this.closed = true;
    for (const uri of [...this.open.keys()]) this.forget(uri);
    for (const done of this.requests.values()) done(undefined, { message: "language server stopped" });
    this.requests.clear();
  }

  private raw(msg: object) {
    invoke("lsp_send", { id: this.id, message: JSON.stringify(msg) }).catch(() => {});
  }

  async send(msg: Message) {
    // the server was stopped, but the Monaco client can't be disposed and keeps asking:
    // answer at once, so its providers don't wait forever
    const req = msg as { id?: number | string; method?: string };
    if (this.closed) {
      if (req.id != null && req.method) {
        this.listener?.({ jsonrpc: "2.0", id: req.id, error: { code: -32800, message: "language server stopped" } } as Message);
      }
      return;
    }
    const out = this.outgoing(msg);
    if (!out) return;
    try {
      await invoke("lsp_send", { id: this.id, message: JSON.stringify(out) });
    } catch {
      // the server stopped — requests just go unanswered
    }
  }

  setListener(listener: Listener) {
    this.listener = listener;
    if (!listener) return;
    const pending = this.queue;
    this.queue = [];
    pending.forEach((m) => listener(m));
  }

  receive(raw: string) {
    let parsed: Message;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const msg = this.incoming(parsed);
    if (!msg) return;
    if (this.listener) this.listener(msg);
    else this.queue.push(msg);
  }

  toString() {
    return `tornos-lsp:${this.server.id}`;
  }
}

// ───── server management ─────

let root: string | null = null;
/** server → process id on the Rust side */
const running = new Map<string, number>();
const transports = new Map<string, TauriTransport>();

function dropTransport(serverId: string) {
  transports.get(serverId)?.dispose();
  transports.delete(serverId);
}
let builtinTsDisabled = false;
/** The TS server (vtsls): needed for Vue too — its server asks tsserver about types (starts on the first request) */
const TS_SERVER = "vtsls";
/** who is waiting for a server to start */
const waiters = new Map<string, ((t: TauriTransport | null) => void)[]>();

/** All servers for a language: on .vue both the Vue server and vtsls work */
function serversFor(languageId: string) {
  return lspState.servers.filter((s) => s.path && s.languages.includes(languageId));
}

/** Start a server (if not yet) and wait for its transport */
function whenRunning(serverId: string): Promise<TauriTransport | null> {
  const ready = transports.get(serverId);
  if (ready) return Promise.resolve(ready);
  const server = lspState.servers.find((s) => s.id === serverId && s.path);
  if (!server || !root) return Promise.resolve(null);
  return new Promise((resolve) => {
    waiters.set(serverId, [...(waiters.get(serverId) ?? []), resolve]);
    start(server);
  });
}

function wake(serverId: string) {
  const list = waiters.get(serverId) ?? [];
  waiters.delete(serverId);
  list.forEach((w) => w(transports.get(serverId) ?? null));
}

/** a tsserver request from the Vue server → vtsls → the response body */
async function forwardTsserver(command: string, args: unknown) {
  const ts = await whenRunning(TS_SERVER);
  if (!ts) throw new Error("no TypeScript server");
  const res = await ts.request<{ body?: unknown } | null>("workspace/executeCommand", {
    command: "typescript.tsserverRequest",
    arguments: [command, args, { isAsync: true, lowPriority: true }],
  });
  return res?.body;
}

async function start(server: ServerInfo) {
  if (!root || running.has(server.id) || lspState.status[server.id]?.status === "starting") return;
  const forRoot = root;
  lspState.status[server.id] = { status: "starting" };

  let transport: TauriTransport | null = null;
  const early: string[] = [];
  const onMessage = new Channel<string>();
  onMessage.onmessage = (raw) => (transport ? transport.receive(raw) : early.push(raw));
  const onExit = new Channel<{ stderr: string }>();
  onExit.onmessage = ({ stderr }) => {
    if (running.get(server.id) !== id) return;
    running.delete(server.id);
    dropTransport(server.id);
    const last = stderr.trim().split("\n").slice(-3).join("\n");
    lspState.status[server.id] = { status: "stopped", message: last || t("сервер завершився") };
  };

  let id: number;
  let started: Started;
  try {
    started = await invoke<Started>("lsp_start", { server: server.id, root: forRoot, onMessage, onExit });
    id = started.id;
  } catch (e) {
    lspState.status[server.id] = { status: "stopped", message: String(e) };
    wake(server.id);
    return;
  }
  if (root !== forRoot) {
    invoke("lsp_stop", { id }).catch(() => {});
    wake(server.id);
    return;
  }
  running.set(server.id, id);
  transport = new TauriTransport(id, server, forRoot, started);
  transports.set(server.id, transport);
  early.forEach((raw) => transport!.receive(raw));

  // the real TS server sees the whole project; the one built into Monaco only open files. No need for both.
  if (server.id === TS_SERVER && !builtinTsDisabled) {
    builtinTsDisabled = true;
    monaco.typescript.typescriptDefaults.setModeConfiguration({});
    monaco.typescript.javascriptDefaults.setModeConfiguration({});
  }

  new monaco.lsp.MonacoLspClient(transport);
  lspState.status[server.id] = { status: "running" };
  wake(server.id);
  scheduleIdleStop();

}

function ensureFor(model: monaco.editor.ITextModel) {
  if (model.uri.scheme !== "file") return;
  for (const server of serversFor(model.getLanguageId())) start(server);
}

/** How long a server lives after the last file of its languages is closed (reopening right away doesn't restart it) */
const IDLE_STOP_MS = 3000;
let idleTimer: number | undefined;

function scheduleIdleStop() {
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(stopIdle, IDLE_STOP_MS);
}

/** A server runs only while at least one file of its languages is open; otherwise it is stopped to free memory. */
function stopIdle() {
  const open = new Set(
    monaco.editor
      .getModels()
      .filter((m) => m.uri.scheme === "file" && !m.isDisposed())
      .map((m) => m.getLanguageId()),
  );
  for (const [serverId, id] of [...running]) {
    const server = lspState.servers.find((s) => s.id === serverId);
    if (server && server.languages.some((l) => open.has(l))) continue;
    invoke("lsp_stop", { id }).catch(() => {});
    running.delete(serverId);
    dropTransport(serverId);
    delete lspState.status[serverId];
  }
}

/** Another folder was opened: stop the old servers, new ones start when files open. */
export function setLspRoot(newRoot: string | null) {
  if (newRoot === root) return;
  root = newRoot;
  for (const id of running.values()) invoke("lsp_stop", { id }).catch(() => {});
  running.clear();
  for (const s of [...transports.keys()]) dropTransport(s);
  lspState.status = {};
  if (root) monaco.editor.getModels().forEach(ensureFor);
}

export function restartServer(serverId: string) {
  const id = running.get(serverId);
  if (id != null) invoke("lsp_stop", { id }).catch(() => {});
  running.delete(serverId);
  dropTransport(serverId);
  delete lspState.status[serverId];
  const server = lspState.servers.find((s) => s.id === serverId);
  if (server) start(server);
}

/** A file was saved to disk — tell the servers (rust-analyzer runs cargo check after that). */
export function notifySaved(model: monaco.editor.ITextModel) {
  for (const tr of transports.values()) tr.saved(model);
}

/** Zed language name ("Vue.js", "TypeScript") → Monaco language id */
function monacoLanguage(zedName: string): string {
  const lower = zedName.toLowerCase();
  const known = monaco.languages
    .getLanguages()
    .find((l) => l.id === lower || l.aliases?.some((a) => a.toLowerCase() === lower));
  // the same way syntax.ts registers languages from extensions
  return known?.id ?? lower.replace(/[^a-z0-9]+/g, "-");
}

/** For extension servers: Zed language names → Monaco ids, languageIds keyed by Monaco id */
function resolveLanguages(s: ServerInfo): ServerInfo {
  const languageIds: Record<string, string> = {};
  const languages = s.extension
    ? s.languages.map((name) => {
        const id = monacoLanguage(name);
        if (s.languageIds[name]) languageIds[id] = s.languageIds[name];
        return id;
      })
    : [...s.languages];
  // languages from extensions ("vue.js" for vtsls): both the lowercased Zed language name and the languageId
  for (const l of s.extraLanguages ?? []) {
    const id = monacoLanguage(l);
    if (!languages.includes(id)) languages.push(id);
    languageIds[id] = l;
  }
  return { ...s, languages, languageIds };
}

/** Reread the server list (an extension was installed or removed) */
export async function reloadServers() {
  try {
    lspState.servers = (await invoke<ServerInfo[]>("lsp_servers")).map(resolveLanguages);
  } catch (e) {
    console.error("[lsp]", e);
    return;
  }
  if (root) monaco.editor.getModels().forEach(ensureFor);
}

export async function initLsp(openFile: (path: string, at?: { line: number; col: number }) => void) {
  await reloadServers();

  // server installation (npm, extensions): shown in the status bar
  listen<{ server: string; status: string }>("lsp-status", ({ payload }) => {
    if (lspState.status[payload.server]?.status !== "starting") return;
    lspState.status[payload.server] = { status: "starting", message: installMessage(payload.status) };
  }).catch(() => {});

  monaco.editor.onDidCreateModel((m) => {
    ensureFor(m);
    m.onDidChangeLanguage(() => {
      ensureFor(m);
      scheduleIdleStop();
    });
  });
  monaco.editor.onWillDisposeModel(scheduleIdleStop);

  // "go to definition" in another file: open it as a tab
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource, selection) {
      if (resource.scheme !== "file") return false;
      const pos =
        selection && "startLineNumber" in selection
          ? { line: selection.startLineNumber, col: selection.startColumn }
          : selection
            ? { line: selection.lineNumber, col: selection.column }
            : { line: 1, col: 1 };
      openFile(resource.path, pos);
      return true;
    },
  });
}

function installMessage(status: string) {
  if (status === "downloading") return t("встановлення…");
  if (status === "checking-for-update") return t("перевірка оновлень…");
  if (status.startsWith("failed")) return status;
  return undefined;
}
