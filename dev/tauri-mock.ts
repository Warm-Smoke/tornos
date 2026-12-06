// Fake Tauri backend to view the UI in a regular browser: `pnpm dev` → /dev/mock.html
// Not part of the app build (vite build only takes index.html).
// A virtual /demo folder with a few files, git with changes, search, an echo terminal.

import meta from "../meta.json";

type Args = Record<string, any>;

const ROOT = "/demo/tornos-demo";
const files: Record<string, string> = {
  "src/main.rs": 'use std::io;\n\n/// Entry point\nfn main() {\n    let name = "Tornos";\n    println!("Hello, {name}!");\n}\n',
  "src/App.vue": '<template>\n  <div class="app">{{ msg }}</div>\n</template>\n\n<script setup lang="ts">\nconst msg: string = "hello";\n</script>\n',
  "src/utils/format.ts": "export function format(n: number): string {\n  return n.toFixed(2);\n}\n",
  "README.md": "# Demo\n\nA demo project for previewing the UI.\n",
  "Cargo.toml": '[package]\nname = "demo"\nversion = "0.1.0"\n',
  ".gitignore": "target\n",
  ".vscode/settings.json": "{}\n",
};

const callbacks = new Map<number, (m: any) => void>();
let nextCb = 1;
const channelIndex = new Map<number, number>();

function emit(channel: unknown, message: unknown) {
  const id = Number(String((channel as { toJSON(): string }).toJSON()).split(":")[1]);
  const index = channelIndex.get(id) ?? 0;
  channelIndex.set(id, index + 1);
  callbacks.get(id)?.({ index, message });
}

function listDir(path: string) {
  const rel = path === ROOT ? "" : path.slice(ROOT.length + 1) + "/";
  const seen = new Map<string, boolean>();
  for (const f of Object.keys(files)) {
    if (!f.startsWith(rel)) continue;
    const rest = f.slice(rel.length);
    const [head, ...tail] = rest.split("/");
    seen.set(head, (seen.get(head) ?? false) || tail.length > 0);
  }
  return [...seen.entries()]
    .map(([name, isDir]) => ({ name, path: `${ROOT}/${rel}${name}`, isDir }))
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
}

const enc = new TextEncoder();

const handlers: Record<string, (a: Args) => unknown> = {
  "plugin:dialog|open": () => ROOT,
  // ask()/confirm() in plugin-dialog 2.9 are a message with buttons; returns the clicked button's label
  "plugin:dialog|message": (a) => {
    const b = a.buttons;
    const ok = b && typeof b === "object" ? String((Object.values(b)[0] as string[])[0]) : "Yes";
    return window.confirm(String(a.message)) ? ok : "Cancel";
  },
  "plugin:opener|open_url": () => null,
  "plugin:opener|reveal_item_in_dir": () => null,
  read_dir: (a) => listDir(a.path),
  read_file: (a) => files[a.path.slice(ROOT.length + 1)] ?? "",
  write_file: (a) => void (files[a.path.slice(ROOT.length + 1)] = a.contents),
  create_entry: (a) => {
    const rel = `${a.dir === ROOT ? "" : a.dir.slice(ROOT.length + 1) + "/"}${a.name}`;
    files[a.isDir ? `${rel}/.keep` : rel] = "";
    return `${ROOT}/${rel}`;
  },
  list_files_cmd: () => Object.keys(files),
  search_text_cmd: (a) => {
    const q = String(a.options.query).toLowerCase();
    const out = Object.entries(files)
      .map(([rel, text]) => ({
        path: `${ROOT}/${rel}`,
        rel,
        matches: text
          .split("\n")
          .map((l, i) => ({ l, i, c: l.toLowerCase().indexOf(q) }))
          .filter((x) => x.c >= 0)
          .map((x) => ({ line: x.i + 1, col: x.c + 1, len: q.length, preview: x.l, previewStart: x.c })),
      }))
      .filter((f) => f.matches.length);
    return { files: out, total: out.reduce((s, f) => s + f.matches.length, 0), truncated: false };
  },
  syntax_info: () => ({
    legend: ["comment", "string", "regexp", "escape", "keyword", "number", "constant", "builtin", "function", "macro", "type", "variable", "parameter", "property", "tag", "attribute", "operator", "punctuation", "label", "namespace", "heading", "link", "emphasis", "strong"],
    languages: [{ name: "Vue.js", source: "vue", suffixes: ["vue"] }],
    errors: [],
  }),
  highlight: () => new ArrayBuffer(0),
  extension_search: () => [
    { id: "vue", name: "Vue", version: "0.4.1", description: "Vue support.", authors: ["Zed Industries"], repository: "https://github.com/zed-extensions/vue", provides: ["languages", "grammars", "language-servers"], downloadCount: 751040, publishedAt: "2026-10-16T22:02:41Z" },
    { id: "catppuccin", name: "Catppuccin", version: "0.2.27", description: "🦀 Soothing pastel theme for Zed", authors: ["Catppuccin"], repository: "https://github.com/catppuccin/zed", provides: ["themes"], downloadCount: 1250439, publishedAt: "2026-09-18T22:55:39Z" },
  ],
  extension_installed: () => [],
  extension_readme: () => "# Readme\n\nDemo README.",
  themes_list: () => ({ themes: [], errors: [] }),
  git_status: () => ({
    repo: true,
    root: ROOT,
    branch: "main",
    upstream: "origin/main",
    ahead: 1,
    behind: 0,
    files: [
      { path: "src/main.rs", index: " ", worktree: "M" },
      { path: "src/utils/format.ts", index: "A", worktree: " " },
      { path: "README.md", index: "?", worktree: "?" },
    ],
  }),
  git_show: (a) => (files[a.path] ?? "").replace("Tornos", "World"),
  git_base: (a) => (a.path === "README.md" || !(a.path in files) ? null : files[a.path].replace("Tornos", "World").replace(/\n[^\n]*\n/, "\nremoved line\n")),
  git_run: () => "",
  lsp_servers: () => [
    { id: "rust-analyzer", name: "rust-analyzer", languages: ["rust"], languageIds: {}, install: "rustup component add rust-analyzer", path: "/usr/bin/rust-analyzer", extension: null, extraLanguages: [] },
    { id: "vtsls", name: "TypeScript (vtsls)", languages: ["typescript", "javascript"], languageIds: {}, install: "npm i -g @vtsls/language-server", path: "npm", extension: null, extraLanguages: [] },
    { id: "ext:vue:vue-language-server", name: "vue-language-server", languages: ["Vue.js"], languageIds: { "Vue.js": "vue" }, install: "", path: "extension", extension: "vue", extraLanguages: [] },
  ],
  lsp_start: () => {
    throw "no language servers in the browser";
  },
  term_spawn: (a) => {
    setTimeout(() => emit(a.onData, enc.encode("\x1b[38;5;180mtornos\x1b[0m demo shell (echo)\r\n$ ").buffer), 50);
    return 1;
  },
  term_write: () => null,
  term_resize: () => null,
  term_kill: () => null,
  term_cd: () => 0,
  app_info: () => ({ os: "linux", arch: "x86_64", extensionsDir: "/home/demo/.local/share/org.warmsmoke.tornos/extensions", dataDir: "/home/demo/.local/share/org.warmsmoke.tornos", treeSitterAbi: 15 }),
};

(window as any).__TAURI_INTERNALS__ = {
  transformCallback(cb: (m: any) => void) {
    const id = nextCb++;
    callbacks.set(id, cb);
    return id;
  },
  unregisterCallback(id: number) {
    callbacks.delete(id);
  },
  async invoke(cmd: string, args: Args = {}) {
    // Tauri window and events: do nothing in the browser
    if (cmd.startsWith("plugin:window|") || cmd.startsWith("plugin:event|")) return cmd.endsWith("is_maximized") ? false : null;
    if (cmd === "plugin:app|version") return meta.version;
    if (cmd === "plugin:app|tauri_version") return "2 (mock)";
    const h = handlers[cmd];
    if (!h) throw `mock: unknown command ${cmd}`;
    // echo terminal: whatever is typed comes back
    if (cmd === "term_write") emit(termChannel, enc.encode(args.data === "\r" ? "\r\n$ " : args.data).buffer);
    if (cmd === "term_spawn") termChannel = args.onData;
    return h(args);
  },
  metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
};
let termChannel: unknown;
