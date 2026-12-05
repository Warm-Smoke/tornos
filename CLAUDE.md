# Warm Smoke Tornos

Our own code editor, "like VS Code, but a bit different". Tauri 2 (Rust) + Vue 3 + Monaco. Styled with the **Warm Smoke Floating Material** kit (`@warmsmoke/floating-material`).
The brand name in the UI is "Warm Smoke" with a space. Identifier: `org.warmsmoke.tornos`.

## Running

```bash
pnpm tauri dev              # the app
pnpm dev                    # frontend only → http://localhost:1420/dev/mock.html (fake backend, see dev/)
cd src-tauri && cargo test --lib                    # Rust tests
TORNOS_TEST_EXT=<folder with unpacked Zed extensions> cargo test --lib -- --ignored   # tests that need network/extensions
pnpm build                  # vue-tsc + vite
./build.sh [linux|windows|all]   # release: Linux binary → release/, Linux packages (deb, rpm, AppImage, pacman) → src-tauri/target/release/bundle/, Windows .exe (cross-compiled via cargo-xwin) → release/
```

Building needs `cmake` (wasmtime-c-api, pulled in by tree-sitter's `wasm` feature).

The version lives **only in `meta.json`** at the repo root: `tauri.conf.json` reads it (`"version": "../meta.json"` → .exe, packages, `getVersion()`), and so do About, the mock and `build.sh`. `Cargo.toml` and `package.json` have no version.

## How it is built

### Rust (`src-tauri/src/`)
| Module | What it does |
|---|---|
| `fs.rs` | `read_dir` (respects .gitignore, skips `.git`), `read_file`, `write_file`, `create_entry` |
| `search.rs` | `list_files_cmd` for Ctrl+P, `search_text_cmd` — project search on the ripgrep core (columns in UTF-16) |
| `syntax/` | tree-sitter highlighting: bundled grammars (`builtin.rs`) + grammars from Zed extensions (`zed.rs`, wasm through wasmtime). `highlight.rs` "paints" bytes, `tokens.rs` maps captures to the legend and encodes Monaco semantic tokens |
| `extensions.rs` | Zed registry (`api.zed.dev`, `max_schema_version=1` is required), install/uninstall, README from GitHub |
| `themes.rs` | Themes from `themes/*.json` of Zed extensions; syntax colors are mapped to the `tokens.rs` legend |
| `terminal.rs` | PTY (`portable-pty`), output as raw bytes through a `Channel` |
| `git.rs` | Through the `git` CLI: status (porcelain v1), show, stage/unstage/discard/commit/pull/push/init |
| `lsp.rs` | Language servers: the `SERVERS` table (from PATH; npm servers are installed on demand into `<data>/servers/<id>`) + servers from extensions (`ext:<extension>:<server>`), stdio ↔ frontend bridge. The frontend cannot start an arbitrary program — only an id from these two sources |
| `ext_host/` | Runs `extension.wasm` from Zed extensions (component + WASI on wasmtime, `zed:extension` API 0.6–0.7, WIT in `src-tauri/wit/zed-0.6.0`). An extension's working folder is `<data>/extension-work/<id>`. Provides the server command, initializationOptions, settings and "additional" settings for other servers (Vue → vtsls) |
| `node.rs` | Node.js + npm: the system ones, or if either is missing, downloads its own Node (LTS, SHA-256 checked) into `<data>/node` |
| `process.rs` | `command()` — a `std::process::Command` that opens no console window on Windows |

Extensions live in `~/.local/share/org.warmsmoke.tornos/extensions/<id>/`.

### Frontend (`src/`)
- `settings.ts` — all IDE settings (reactive + localStorage, new fields come from `DEFAULTS`). The page is `components/settings/SettingsPage.vue`, opened as a tab (`ws.openSettings(section)`).
- `i18n.ts` + `i18n.en.ts` — translation. The key is the Ukrainian text: `t("Відкрити папку")`. **New UI string → `t(...)` + a translation in `i18n.en.ts`.** Plurals — `plural(n, [uk×3], [en×2])`. In components where `t` is taken by a loop variable, import it as `tr`. Ukrainian strings that are i18n keys (including command titles in `commands.ts`) stay Ukrainian.
- `editor/keybindings.ts` — keybindings: `DEFAULT_KEYS` + `settings.keybindings`. The key comes from `e.code` (works on any layout). `IN_TERMINAL` — what the app takes away from the shell.
- `editor/codeSchemes.ts` — code colors (Warm Smoke, VS Code Dark+/Light+, Monokai, One Dark, GitHub Dark), separate from the UI theme. The Monaco theme "tornos" is built by `stores/themes.ts` from the theme + scheme + custom background.
- `stores/` — Pinia: `workspace` (folder, tabs: file / extension / diff / settings), `ui` (sidebar, terminal, palette; persisted in localStorage), `git`, `themes`, `extensions`.
- `editor/` — `monaco.ts` (workers, warm-smoke theme), `syntax.ts` (semantic tokens provider), `lsp.ts` (`monaco.lsp` client + our transport), `commands.ts` (all palette commands), `icons.ts` (Material Icon Theme), `fuzzy.ts`, `middleClick.ts`.
- `components/` — `App.vue` puts everything together and catches keybindings (window, capture phase).
- Colors: kit tokens + our own `--git-*`, `--error-text`, `--match`, `--link` in `styles/main.css`. Zed themes override them in `stores/themes.ts` (`KIT_VARS`). Panel backgrounds are separate: `--sidebar-bg`, `--editor-bg` (from settings). Panel glow `--float-glow` is always off (`stores/themes.ts`). Don't hardcode colors in components.

### Pitfalls
- **All text in the repo is English**: docs, changelog, comments, messages, Rust errors. Ukrainian only where it is localization (i18n keys and the strings passed to `t()`).
- **Windows**: the code must compile for Windows too (`cargo xwin check --target x86_64-pc-windows-msvc --lib`). Unix-only things go under `#[cfg(unix)]` (PTY: `shell_is_idle`, `chmod` in ext_host). Child processes are started through `process::command()`. Cross-compilation: `src-tauri/.cargo/config.toml` sets `TARGET_CFLAGS=-DLIBWASM_STATIC` — without it lld-link leaves wasmtime addresses empty in tree-sitter's C code and the `.exe` crashes on start.
- **License — MPL-2.0** (`LICENSE`). New dependencies only with MPL-2.0-compatible licenses (MIT, Apache, BSD, ISC, Zlib, MPL…). The kit `@warmsmoke/floating-material` (MPL-2.0) comes from GitHub (`package.json`). Third-party license texts are in `THIRD_PARTY_LICENSES.md` (bundled into the app, shown in About). Regenerate it with `pnpm licenses:generate` (`scripts/third-party-licenses.mjs`; needs `cargo install --locked cargo-about --features cli`) whenever dependencies change; things that are not packages go into `MANUAL` in that script.
- **WebKitGTK draws native controls with the GTK theme**, and the `<select>` menu can't be styled at all. Hence `color-scheme` on `:root`, and `components/SelectBox.vue` instead of `<select>`.
- **Vue LSP** = the Vue server from the extension + vtsls with the `@vue/typescript-plugin` plugin. `.vue` is opened in both (in vtsls with languageId `vue.js` — languages come from `vtsls.tsserver.globalPlugins[].languages` provided by extensions). The Vue server sends `tsserver/request` → `TauriTransport` forwards it to vtsls as `typescript.tsserverRequest` and answers with `tsserver/response`.
- **Semantic tokens from LSP are off** (the transport drops `semanticTokensProvider`): highlighting is tree-sitter only.
- **The Monaco LSP client** lowercases URIs, sends `rootUri: null`, gives every server every model and does not declare `workspace.configuration`. `TauriTransport` in `editor/lsp.ts` fixes this. The transport handles diagnostics (push and pull, `workspace/diagnostic/refresh`, `didSave`) itself, bypassing the client: the client mixed push with pull and ignored refresh. Marker owners are `lsp:<id>` and `lsp:<id>:pull`. The client can't `dispose` — when the folder changes, old servers are simply stopped.
- **Pattern priority in queries**: in Zed queries the later pattern wins, in queries from tree-sitter crates the first one does (`later_pattern_wins`).
- **Middle mouse button** in WebKitGTK pastes the primary selection — blocked in `editor/middleClick.ts`.
- Keybindings while the terminal has focus: the shell gets everything except the list in `editor/terminalKeys.ts`.

## What works
Version — see `meta.json` and CHANGELOG.md. Custom window title bar (`components/TitleBar.vue`, `decorations: false`; resize edges are invisible strips), bottom panel "Problems | Terminal" (`components/BottomPanel.vue`, Monaco markers → `editor/problems.ts`), About section. Settings (uk/en language, theme, code colors, backgrounds, scale, editor, terminal, keybindings with recording), buttons at the bottom of the sidebar and a terminal button in the status bar, autosave, format on save. File tree (icons, git colors, creating files/folders, context menu), tabs, Monaco with tree-sitter highlighting, Ctrl+P / Ctrl+Shift+P / Ctrl+G, project search, terminal, Git (staging, commit, diff, pull/push), Zed extensions (languages, grammars, themes, language servers through `extension.wasm`), LSP (table in `lsp.rs` + extensions; Vue through vtsls), resizing the sidebar and terminal. Windows build (cross-compiled from Linux).

## Not there yet / ideas
- Older Zed extension API versions (0.0.x–0.5) — only 0.6–0.7 for now. Server settings (`get-settings` returns empty ones).
- Icons from `icon-themes` of Zed extensions, snippets.
- Renaming/deleting files in the tree, drag&drop.
- Choosing and configuring language servers in settings; Problems for the whole project, not just open files.
