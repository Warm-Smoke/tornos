# Warm Smoke Tornos

Власне IDE: як VS Code, але трохи інакше. Tornos (τόρνος) — грецькою «верстат».

Tauri 2 (Rust) + Vue 3 + Monaco, стиль — Warm Smoke Floating Material.

## Що вміє

- **Редактор** Monaco з підсвіткою tree-sitter (Rust, TS/TSX/JS, CSS, HTML, JSON, TOML, Markdown, Python, Shell + мови з розширень Zed)
- **Розширення Zed**: каталог, встановлення, мови, граматики й теми
- **Файли**: дерево з іконками й кольорами git, створення файлів і тек, `Ctrl+P`, пошук по проєкту (ядро ripgrep)
- **Git**: зміни, індекс, коміт, pull/push, diff
- **Термінал** (справжній PTY) і панель **«Проблеми»** (помилки й попередження)
- **LSP**: rust-analyzer, TypeScript, Pyright, bash, taplo, gopls, clangd — якщо встановлені
- **Налаштування**: мова (українська/English), тема, кольори коду (VS Code Dark+, Monokai…), фони панелей, редактор, термінал, гарячі клавіші
- Своя верхня панель вікна, палітра команд `Ctrl+Shift+P`

## Збірка

Потрібні Rust, pnpm, `cmake` (для wasmtime) і залежності Tauri для Linux.

```bash
pnpm install
pnpm tauri dev      # запуск
pnpm tauri build    # пакети в src-tauri/target/release/bundle
```

Лише інтерфейс у браузері, з фейковим бекендом: `pnpm dev` → http://localhost:1420/dev/mock.html

Тести Rust: `cd src-tauri && cargo test --lib`

Як усе влаштовано — у [CLAUDE.md](CLAUDE.md). Що змінилось — у [CHANGELOG.md](CHANGELOG.md).
