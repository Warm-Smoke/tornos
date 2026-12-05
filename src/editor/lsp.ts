// LSP: мовні сервери з Rust (src-tauri/src/lsp.rs) + клієнт, вбудований у Monaco (monaco.lsp).
//
// Клієнт Monaco зроблений для одного сервера на сторінку, тож наш транспорт його «підправляє»:
//   • initialize: додаємо корінь проєкту (клієнт шле rootUri: null, а rust-analyzer без нього сліпий);
//   • didOpen/didChange/didClose: серверу йдуть лише файли його мов і лише з диска (не git-диффи);
//   • URI: клієнт переводить їх у нижній регістр — на Linux це інший файл, повертаємо справжній.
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
  /** id мов Monaco (для серверів з розширень — уже зведені з назв мов Zed, див. resolveLanguages) */
  languages: string[];
  /** id мови Monaco → languageId для LSP («vue-js» → «vue») */
  languageIds: Record<string, string>;
  install: string;
  /** повний шлях, «npm» (поставимо самі) чи «extension»; null — недоступний */
  path: string | null;
  /** id розширення Zed, якщо сервер з нього */
  extension: string | null;
  /** мови, які серверу додали розширення (vtsls + плагін Vue → «vue.js») */
  extraLanguages: string[];
}

/** Що повертає lsp_start */
interface Started {
  id: number;
  initializationOptions: unknown;
  workspaceConfiguration: Record<string, unknown> | null;
}

export type ServerStatus = "starting" | "running" | "stopped";

/** Для рядка стану: що з сервером для мови поточного файлу */
export const lspState = reactive({
  servers: [] as ServerInfo[],
  status: {} as Record<string, { status: ServerStatus; message?: string }>,
});

// ───── перетворення URI ─────

/** справжній URI моделі для «здрібнілого» URI від клієнта Monaco */
function realUri(uri: string): string {
  const lower = uri.toLowerCase();
  const m = monaco.editor.getModels().find((x) => x.uri.toString(true).toLowerCase() === lower);
  return (m?.uri ?? monaco.Uri.parse(uri)).toString();
}

/** Пройтися по повідомленню і переписати всі file:// рядки */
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

// ───── діагностика → маркери ─────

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
    // теги LSP і Monaco збігаються: 1 — зайве, 2 — застаріле
    tags: d.tags?.filter((x) => x === 1 || x === 2),
    startLineNumber: d.range.start.line + 1,
    startColumn: d.range.start.character + 1,
    endLineNumber: d.range.end.line + 1,
    endColumn: d.range.end.character + 1,
  };
}

// ───── транспорт ─────

class TauriTransport implements Transport {
  private listener: Listener;
  private queue: Message[] = [];
  /** файли, які цьому серверу не належать (у нижньому регістрі, як їх шле клієнт) */
  private ignored = new Set<string>();
  /**
   * Діагностику збираємо самі, а не клієнтом Monaco: він кладе push і pull в одного «власника»
   * маркерів (і вони затирають одне одного), не відповідає на workspace/diagnostic/refresh
   * і не шле didSave — а rust-analyzer саме після нього запускає cargo check.
   */
  private open = new Map<string, monaco.editor.ITextModel>(); // справжній URI → модель
  private pull = false;
  private pullTimers = new Map<string, number>();
  /** наші власні запити до сервера (клієнт Monaco про них не знає): id → обробник відповіді */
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

  /** Запит від нас (не від клієнта Monaco) */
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

  /** Розділ налаштувань за шляхом «a.b.c» (workspace/configuration) */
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

    // після initialized сервер чекає налаштувань (vtsls, наприклад, саме так дізнається про плагін Vue)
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
      // configuration: на workspace/configuration відповідаємо ми (configSection). Без цього прапорця
      // vtsls не питає налаштувань і не бачить плагіна Vue — .vue для нього чужі.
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
        // мова Monaco → languageId, якого чекає сервер («vue-js» → «vue»)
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

    // відповідь на наш власний запит — клієнт про нього не знає
    if (m.id != null && !m.method && this.requests.has(String(m.id))) {
      const done = this.requests.get(String(m.id))!;
      this.requests.delete(String(m.id));
      done(m.result, (m as { error?: { message: string } }).error);
      return null;
    }

    // налаштування: клієнт Monaco на workspace/configuration не відповідає — відповідаємо самі
    if (m.method === "workspace/configuration" && m.id != null) {
      const items = (m.params as { items?: { section?: string }[] } | undefined)?.items ?? [];
      this.raw({ jsonrpc: "2.0", id: m.id, result: items.map((i) => this.configSection(i.section)) });
      return null;
    }

    // Vue (і подібні): сервер просить TS-сервер виконати запит tsserver — пересилаємо у vtsls
    if (m.method === "tsserver/request") {
      const raw = m.params as unknown as unknown[];
      const [reqId, command, args] = (Array.isArray(raw?.[0]) ? raw[0] : raw) as [number, string, unknown];
      forwardTsserver(command, args)
        .then((body) => this.notify("tsserver/response", [[reqId, body]]))
        .catch(() => this.notify("tsserver/response", [[reqId, undefined]]));
      return null;
    }

    // відповідь на initialize
    const caps = m.id != null && !m.method ? (m.result?.capabilities as Record<string, unknown> | undefined) : undefined;
    if (caps) {
      // підсвітку робить tree-sitter (однаково для всіх мов і тем); семантичні токени сервера
      // перекривали б її, а на .vue сперечалися б два сервери
      delete caps.semanticTokensProvider;
      // pull-діагностику ховаємо від клієнта, робимо самі
      if (caps.diagnosticProvider) {
        this.pull = true;
        delete caps.diagnosticProvider;
        for (const uri of this.open.keys()) this.schedulePull(uri, 0);
      }
      // Клієнт реєструє можливості сервера без documentSelector — тобто для ВСІХ мов: тоді TS-сервер
      // перехоплює підсвітку й підказки у .vue, .rs… Обмежуємо кожну можливість мовами сервера.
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
      // те саме для динамічних реєстрацій без селектора
      for (const r of m.params.registrations as { method: string; registerOptions?: { documentSelector?: unknown } }[]) {
        if (!r.method.startsWith("textDocument/")) continue;
        if (!r.registerOptions?.documentSelector) r.registerOptions = { ...r.registerOptions, documentSelector: this.selector() };
      }
    }

    // сервер просить перезапитати діагностику (rust-analyzer — коли завантажив проєкт або пройшов cargo check)
    if (m.method === "workspace/diagnostic/refresh" && m.id != null) {
      this.raw({ jsonrpc: "2.0", id: m.id, result: null });
      for (const uri of this.open.keys()) this.schedulePull(uri, 0);
      return null;
    }

    if (m.method === "textDocument/publishDiagnostics" && m.params?.uri) {
      // файли, не відкриті в редакторі, поки пропускаємо: «Проблеми» показують лише відкриті
      const model = this.modelFor(m.params.uri);
      if (model) monaco.editor.setModelMarkers(model, this.pushOwner, (m.params.diagnostics ?? []).map(toMarker));
      return null;
    }

    // клієнт шукає моделі за розкодованим URI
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

  /** Файл збережено: didSave (rust-analyzer запускає cargo check) і свіжа діагностика. */
  saved(model: monaco.editor.ITextModel) {
    const uri = model.uri.toString();
    if (!this.open.has(uri)) return;
    this.raw({ jsonrpc: "2.0", method: "textDocument/didSave", params: { textDocument: { uri } } });
    this.schedulePull(uri, 0);
  }

  /** Сервер зупинився — його маркери вже неактуальні. */
  dispose() {
    for (const uri of [...this.open.keys()]) this.forget(uri);
    for (const done of this.requests.values()) done(undefined, { message: "language server stopped" });
    this.requests.clear();
  }

  private raw(msg: object) {
    invoke("lsp_send", { id: this.id, message: JSON.stringify(msg) }).catch(() => {});
  }

  async send(msg: Message) {
    const out = this.outgoing(msg);
    if (!out) return;
    try {
      await invoke("lsp_send", { id: this.id, message: JSON.stringify(out) });
    } catch {
      // сервер зупинився — запити просто без відповіді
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

// ───── керування серверами ─────

let root: string | null = null;
/** сервер → id процесу на боці Rust */
const running = new Map<string, number>();
const transports = new Map<string, TauriTransport>();

function dropTransport(serverId: string) {
  transports.get(serverId)?.dispose();
  transports.delete(serverId);
}
let builtinTsDisabled = false;
/** TS-сервер (vtsls): потрібен і для Vue — його сервер просить tsserver про типи (стартує на першому запиті) */
const TS_SERVER = "vtsls";
/** хто чекає, поки сервер запуститься */
const waiters = new Map<string, ((t: TauriTransport | null) => void)[]>();

/** Усі сервери для мови: на .vue працюють і сервер Vue, і vtsls */
function serversFor(languageId: string) {
  return lspState.servers.filter((s) => s.path && s.languages.includes(languageId));
}

/** Запустити сервер (якщо ще ні) і дочекатися його транспорту */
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

/** tsserver-запит від сервера Vue → vtsls → тіло відповіді */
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

  // справжній TS-сервер бачить увесь проєкт; вбудований у Monaco — лише відкриті файли. Двох не треба.
  if (server.id === TS_SERVER && !builtinTsDisabled) {
    builtinTsDisabled = true;
    monaco.typescript.typescriptDefaults.setModeConfiguration({});
    monaco.typescript.javascriptDefaults.setModeConfiguration({});
  }

  new monaco.lsp.MonacoLspClient(transport);
  lspState.status[server.id] = { status: "running" };
  wake(server.id);

}

function ensureFor(model: monaco.editor.ITextModel) {
  if (model.uri.scheme !== "file") return;
  for (const server of serversFor(model.getLanguageId())) start(server);
}

/** Відкрили іншу теку: старі сервери зупиняємо, нові стартують, коли відкриються файли. */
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

/** Файл збережено на диск — сказати серверам (rust-analyzer після цього проганяє cargo check). */
export function notifySaved(model: monaco.editor.ITextModel) {
  for (const tr of transports.values()) tr.saved(model);
}

/** Назва мови Zed («Vue.js», «TypeScript») → id мови Monaco */
function monacoLanguage(zedName: string): string {
  const lower = zedName.toLowerCase();
  const known = monaco.languages
    .getLanguages()
    .find((l) => l.id === lower || l.aliases?.some((a) => a.toLowerCase() === lower));
  // так само, як syntax.ts реєструє мови з розширень
  return known?.id ?? lower.replace(/[^a-z0-9]+/g, "-");
}

/** Для серверів з розширень: назви мов Zed → id Monaco, languageIds — за id Monaco */
function resolveLanguages(s: ServerInfo): ServerInfo {
  const languageIds: Record<string, string> = {};
  const languages = s.extension
    ? s.languages.map((name) => {
        const id = monacoLanguage(name);
        if (s.languageIds[name]) languageIds[id] = s.languageIds[name];
        return id;
      })
    : [...s.languages];
  // мови від розширень («vue.js» для vtsls): це й назва мови Zed у нижньому регістрі, і languageId
  for (const l of s.extraLanguages ?? []) {
    const id = monacoLanguage(l);
    if (!languages.includes(id)) languages.push(id);
    languageIds[id] = l;
  }
  return { ...s, languages, languageIds };
}

/** Перечитати список серверів (встановили чи видалили розширення) */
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

  // встановлення сервера (npm, розширення): показуємо в рядку стану
  listen<{ server: string; status: string }>("lsp-status", ({ payload }) => {
    if (lspState.status[payload.server]?.status !== "starting") return;
    lspState.status[payload.server] = { status: "starting", message: installMessage(payload.status) };
  }).catch(() => {});

  monaco.editor.onDidCreateModel((m) => {
    ensureFor(m);
    m.onDidChangeLanguage(() => ensureFor(m));
  });

  // «перейти до визначення» в інший файл: відкриваємо його вкладкою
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
