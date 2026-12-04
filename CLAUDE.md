# Warm Smoke Tornos

Власне IDE «як VSCode, але трохи інакше». Tauri 2 (Rust) + Vue 3 + Monaco. Стиль — кіт **Warm Smoke Floating Material** (`@warmsmoke/floating-material`).
Назва бренду в UI — «Warm Smoke» з пробілом. Ідентифікатор: `org.warmsmoke.tornos`.

## Запуск

```bash
pnpm tauri dev              # програма
pnpm dev                    # лише фронтенд → http://localhost:1420/dev/mock.html (фейковий бекенд, див. dev/)
cd src-tauri && cargo test --lib                    # тести Rust
TORNOS_TEST_EXT=<тека з розпакованими розширеннями Zed> cargo test --lib -- --ignored   # тести з мережею/розширеннями
pnpm build                  # vue-tsc + vite
```

Для збірки потрібен `cmake` (wasmtime-c-api, через tree-sitter з фічею `wasm`).

## Як влаштовано

### Rust (`src-tauri/src/`)
| Модуль | Що робить |
|---|---|
| `fs.rs` | `read_dir` (з урахуванням .gitignore, без `.git`), `read_file`, `write_file`, `create_entry` |
| `search.rs` | `list_files_cmd` для Ctrl+P, `search_text_cmd` — пошук по проєкту на ядрі ripgrep (колонки в UTF-16) |
| `syntax/` | Підсвітка tree-sitter: вшиті граматики (`builtin.rs`) + граматики з розширень Zed (`zed.rs`, wasm через wasmtime). `highlight.rs` «фарбує» байти, `tokens.rs` зводить захоплення до легенди й кодує в семантичні токени Monaco |
| `extensions.rs` | Реєстр Zed (`api.zed.dev`, обов'язково `max_schema_version=1`), встановлення/видалення, README з GitHub |
| `themes.rs` | Теми з `themes/*.json` розширень Zed; синтаксис зводиться до легенди `tokens.rs` |
| `terminal.rs` | PTY (`portable-pty`), вивід сирими байтами через `Channel` |
| `git.rs` | Через `git` CLI: статус (porcelain v1), show, stage/unstage/discard/commit/pull/push/init |
| `lsp.rs` | Таблиця відомих мовних серверів (`SERVERS`) і міст stdio ↔ фронтенд. Фронтенд не може запустити довільну програму — лише id з таблиці |

Розширення лежать у `~/.local/share/org.warmsmoke.tornos/extensions/<id>/`.

### Фронтенд (`src/`)
- `settings.ts` — усі налаштування IDE (reactive + localStorage, нові поля беруться з `DEFAULTS`). Сторінка — `components/settings/SettingsPage.vue`, відкривається вкладкою (`ws.openSettings(section)`).
- `i18n.ts` + `i18n.en.ts` — переклад. Ключ — український текст: `t("Відкрити папку")`. **Новий рядок у UI → `t(...)` + переклад у `i18n.en.ts`.** Множина — `plural(n, [уk×3], [en×2])`. У компонентах, де `t` зайнята змінною циклу, імпортувати як `tr`.
- `editor/keybindings.ts` — гарячі клавіші: `DEFAULT_KEYS` + `settings.keybindings`. Клавіша з `e.code` (працює на будь-якій розкладці). `IN_TERMINAL` — що програма забирає в шела.
- `editor/codeSchemes.ts` — кольори коду (Warm Smoke, VS Code Dark+/Light+, Monokai, One Dark, GitHub Dark), окремо від теми інтерфейсу. Тему Monaco «tornos» збирає `stores/themes.ts` з теми + схеми + власного фону.
- `stores/` — Pinia: `workspace` (тека, вкладки: file / extension / diff), `ui` (бічна панель, термінал, палітра; зберігається в localStorage), `git`, `themes`, `extensions`.
- `editor/` — `monaco.ts` (воркери, тема warm-smoke), `syntax.ts` (провайдер семантичних токенів), `lsp.ts` (клієнт `monaco.lsp` + наш транспорт), `commands.ts` (усі команди палітри), `icons.ts` (Material Icon Theme), `fuzzy.ts`, `middleClick.ts`.
- `components/` — `App.vue` збирає все й ловить гарячі клавіші (window, фаза захоплення).
- Кольори: токени кіта + власні `--git-*`, `--error-text`, `--match`, `--link` у `styles/main.css`. Теми Zed перевизначають їх у `stores/themes.ts` (`KIT_VARS`). Фони панелей окремо: `--sidebar-bg`, `--editor-bg` (з налаштувань). Тінь панелей — `--float-glow` (за замовчуванням вимкнена). Не хардкодити кольори в компонентах.

### Підводні камені
- **Повідомлення помилок у Rust — англійською** (без локалізації). Українською лише коментарі.
- **WebKitGTK малює рідні елементи темою GTK**, а меню `<select>` не стилізується взагалі. Тому `color-scheme` на `:root`, а замість `<select>` — `components/SelectBox.vue`.
- **Клієнт LSP у Monaco** переводить URI у нижній регістр, шле `rootUri: null` і віддає кожному серверу всі моделі. `TauriTransport` у `editor/lsp.ts` це виправляє. Клієнт не вміє `dispose` — при зміні теки старі сервери просто зупиняються.
- **Пріоритет шаблонів у запитах**: у запитах Zed перемагає пізніший шаблон, у запитах з крейтів tree-sitter — перший (`later_pattern_wins`).
- **Середня кнопка миші** у WebKitGTK вставляє первинне виділення — блокується в `editor/middleClick.ts`.
- Гарячі клавіші, коли фокус у терміналі: шел отримує все, крім списку в `editor/terminalKeys.ts`.

## Що працює
Версія **0.1.0** (див. CHANGELOG.md). Своя верхня панель вікна (`components/TitleBar.vue`, `decorations: false`; краї для зміни розміру — невидимі смужки), нижня панель «Проблеми | Термінал» (`components/BottomPanel.vue`, маркери Monaco → `editor/problems.ts`), розділ «Про програму». Налаштування (мова uk/en, тема, кольори коду, фони, тінь, масштаб, редактор, термінал, гарячі клавіші з записом), кнопки внизу бічної панелі й кнопка термінала в рядку стану, автозбереження, форматування при збереженні. Дерево файлів (іконки, git-кольори, створення файлів/тек, контекстне меню), вкладки, Monaco з підсвіткою tree-sitter, Ctrl+P / Ctrl+Shift+P / Ctrl+G, пошук по проєкту, термінал, Git (стейдж, коміт, diff, pull/push), розширення Zed (мови, граматики, теми), LSP для серверів з таблиці в `lsp.rs`, зміна розміру бічної панелі й термінала.

## Чого ще нема / ідеї
- Запуск `extension.wasm` з розширень Zed (хост `zed:extension` на wasmtime) — тоді розширення самі ставитимуть мовні сервери (Vue, Svelte…).
- Vue LSP (потребує TS-плагін `@vue/typescript-plugin` і пересилання `tsserver/request`).
- Іконки з `icon-themes` розширень Zed, сніпети.
- Перейменування/видалення файлів у дереві, drag&drop.
- Вибір і налаштування мовних серверів у налаштуваннях; «Проблеми» для всього проєкту, а не лише відкритих файлів.
