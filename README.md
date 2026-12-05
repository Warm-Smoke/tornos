# Warm Smoke Tornos

A code editor of our own: like VS Code, but a bit different. Tornos (τόρνος) is Greek for "lathe".

Tauri 2 (Rust) + Vue 3 + Monaco, styled with Warm Smoke Floating Material.

## Features

- **Editor**: Monaco with tree-sitter highlighting (Rust, TS/TSX/JS, CSS, HTML, JSON, TOML, Markdown, Python, Shell + languages from Zed extensions)
- **Zed extensions**: catalog, install, languages, grammars, themes and language servers (`extension.wasm` runs on wasmtime)
- **Files**: tree with icons and git colors, creating files and folders, `Ctrl+P`, project-wide search (ripgrep core)
- **Git**: changes, staging, commit, pull/push, diff
- **Terminal** (a real PTY) and a **Problems** panel (errors and warnings)
- **LSP**: rust-analyzer, TypeScript (vtsls), Pyright, bash, taplo, gopls, clangd and servers from extensions (e.g. Vue). npm-based servers install themselves
- **Settings**: language (Ukrainian/English), theme, code colors (VS Code Dark+, Monokai…), panel backgrounds, editor, terminal, keybindings
- Custom title bar, command palette `Ctrl+Shift+P`

## Building

You need Rust, pnpm, `cmake` (for wasmtime) and the Tauri dependencies for Linux.

```bash
pnpm install
pnpm tauri dev      # run
./build.sh          # release for Linux and/or Windows (.exe) → release/
```

Without an argument `./build.sh` asks which platform to build; `./build.sh linux`, `windows` or `all` skips the question. The Windows build is a cross-compile via `cargo-xwin` (needs `clang`, `lld`, `llvm`). On Windows itself there is no script: `pnpm tauri build --no-bundle`.

UI only, in a browser with a fake backend: `pnpm dev` → http://localhost:1420/dev/mock.html

Rust tests: `cd src-tauri && cargo test --lib`

How it all works is in [CLAUDE.md](CLAUDE.md). What changed is in [CHANGELOG.md](CHANGELOG.md).

## License

[Mozilla Public License 2.0](LICENSE). Third-party components keep their own licenses — see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) (also shown in the app: Settings → About).
