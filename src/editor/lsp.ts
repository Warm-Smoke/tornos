// LSP: мовні сервери з Rust (src-tauri/src/lsp.rs) + клієнт, вбудований у Monaco (monaco.lsp).
//
// Клієнт Monaco зроблений для одного сервера на сторінку, тож наш транспорт його «підправляє»:
//   • initialize: додаємо корінь проєкту (клієнт шле rootUri: null, а rust-analyzer без нього сліпий);
//   • didOpen/didChange/didClose: серверу йдуть лише файли його мов і лише з диска (не git-диффи);
//   • URI: клієнт переводить їх у нижній регістр — на Linux це інший файл, повертаємо справжній.
import { Channel, invoke } from "@tauri-apps/api/core";
import { t } from "../i18n";
import { reactive } from "vue";
import { monaco } from "./monaco";

type Transport = ConstructorParameters<typeof monaco.lsp.MonacoLspClient>[0];
type Message = Parameters<Transport["send"]>[0];
type Listener = Parameters<Transport["setListener"]>[0];

export interface ServerInfo {
  id: string;
  name: string;
  languages: string[];
  install: string;
  path: string | null;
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

// ───── транспорт ─────

class TauriTransport implements Transport {
  private listener: Listener;
  private queue: Message[] = [];
  /** файли, які цьому серверу не належать (у нижньому регістрі, як їх шле клієнт) */
  private ignored = new Set<string>();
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
    private server: ServerInfo,
    private root: string,
  ) {}

  private outgoing(msg: Message): Message | null {
    const m = msg as { method?: string; params?: Record<string, any> };
    const p = m.params;

    if (m.method === "initialize" && p) {
      const rootUri = monaco.Uri.file(this.root).toString();
      p.processId = null;
      p.rootUri = rootUri;
      p.rootPath = this.root;
      p.workspaceFolders = [{ uri: rootUri, name: this.root.split("/").pop() }];
      p.clientInfo = { name: "Warm Smoke Tornos" };
      p.capabilities = { ...p.capabilities, workspace: { ...p.capabilities?.workspace, workspaceFolders: true } };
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
      } else if (this.ignored.has(key)) {
        if (m.method === "textDocument/didClose") this.ignored.delete(key);
        return null;
      }
    }
    return mapUris(msg, realUri) as Message;
  }

  private incoming(msg: Message): Message | null {
    const m = msg as { method?: string; params?: { uri?: string } };
    // діагностика для файлів, яких нема серед моделей: клієнту нікуди її показати (і він падає)
    if (m.method === "textDocument/publishDiagnostics" && m.params?.uri) {
      const uri = monaco.Uri.parse(m.params.uri).toString(true).toLowerCase();
      if (!monaco.editor.getModels().some((x) => x.uri.toString(true).toLowerCase() === uri)) return null;
    }
    // клієнт шукає моделі за розкодованим URI
    return mapUris(msg, (u) => monaco.Uri.parse(u).toString(true)) as Message;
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
let builtinTsDisabled = false;

function serverFor(languageId: string) {
  return lspState.servers.find((s) => s.path && s.languages.includes(languageId));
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
    const last = stderr.trim().split("\n").slice(-3).join("\n");
    lspState.status[server.id] = { status: "stopped", message: last || t("сервер завершився") };
  };

  let id: number;
  try {
    id = await invoke<number>("lsp_start", { server: server.id, root: forRoot, onMessage, onExit });
  } catch (e) {
    lspState.status[server.id] = { status: "stopped", message: String(e) };
    return;
  }
  if (root !== forRoot) {
    invoke("lsp_stop", { id }).catch(() => {});
    return;
  }
  running.set(server.id, id);
  transport = new TauriTransport(id, server, forRoot);
  early.forEach((raw) => transport!.receive(raw));

  // справжній TS-сервер бачить увесь проєкт; вбудований у Monaco — лише відкриті файли. Двох не треба.
  if (server.id === "typescript" && !builtinTsDisabled) {
    builtinTsDisabled = true;
    monaco.typescript.typescriptDefaults.setModeConfiguration({});
    monaco.typescript.javascriptDefaults.setModeConfiguration({});
  }

  new monaco.lsp.MonacoLspClient(transport);
  lspState.status[server.id] = { status: "running" };
}

function ensureFor(model: monaco.editor.ITextModel) {
  if (model.uri.scheme !== "file") return;
  const server = serverFor(model.getLanguageId());
  if (server) start(server);
}

/** Відкрили іншу теку: старі сервери зупиняємо, нові стартують, коли відкриються файли. */
export function setLspRoot(newRoot: string | null) {
  if (newRoot === root) return;
  root = newRoot;
  for (const id of running.values()) invoke("lsp_stop", { id }).catch(() => {});
  running.clear();
  lspState.status = {};
  if (root) monaco.editor.getModels().forEach(ensureFor);
}

export function restartServer(serverId: string) {
  const id = running.get(serverId);
  if (id != null) invoke("lsp_stop", { id }).catch(() => {});
  running.delete(serverId);
  delete lspState.status[serverId];
  const server = lspState.servers.find((s) => s.id === serverId);
  if (server) start(server);
}

export async function initLsp(openFile: (path: string, at?: { line: number; col: number }) => void) {
  try {
    lspState.servers = await invoke<ServerInfo[]>("lsp_servers");
  } catch (e) {
    console.error("[lsp]", e);
    return;
  }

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
