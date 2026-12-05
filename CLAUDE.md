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
./build.sh [linux|windows|all]   # реліз у release/: Linux (бінарник + pacman) і Windows .exe (крос через cargo-xwin)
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
| `lsp.rs` | Мовні сервери: таблиця `SERVERS` (з PATH; npm-сервери за потреби ставить сам у `<дані>/servers/<id>`) + сервери з розширень (`ext:<розширення>:<сервер>`), міст stdio ↔ фронтенд. Фронтенд не може запустити довільну програму — лише id з цих двох джерел |
| `ext_host/` | Запуск `extension.wasm` з розширень Zed (компонент + WASI на wasmtime, API `zed:extension` 0.6–0.7, WIT у `src-tauri/wit/zed-0.6.0`). Робоча тека розширення — `<дані>/extension-work/<id>`. Дає команду сервера, initializationOptions, налаштування і «додаткові» налаштування для інших серверів (Vue → vtsls) |
| `node.rs` | Node.js + npm: системні, а якщо нема обох — завантажує свій Node (LTS, SHA-256) у `<дані>/node` |

Розширення лежать у `~/.local/share/org.warmsmoke.tornos/extensions/<id>/`.

### Фронтенд (`src/`)
- `settings.ts` — усі налаштування IDE (reactive + localStorage, нові поля беруться з `DEFAULTS`). Сторінка — `components/settings/SettingsPage.vue`, відкривається вкладкою (`ws.openSettings(section)`).
- `i18n.ts` + `i18n.en.ts` — переклад. Ключ — український текст: `t("Відкрити папку")`. **Новий рядок у UI → `t(...)` + переклад у `i18n.en.ts`.** Множина — `plural(n, [уk×3], [en×2])`. У компонентах, де `t` зайнята змінною циклу, імпортувати як `tr`.
- `editor/keybindings.ts` — гарячі клавіші: `DEFAULT_KEYS` + `settings.keybindings`. Клавіша з `e.code` (працює на будь-якій розкладці). `IN_TERMINAL` — що програма забирає в шела.
- `editor/codeSchemes.ts` — кольори коду (Warm Smoke, VS Code Dark+/Light+, Monokai, One Dark, GitHub Dark), окремо від теми інтерфейсу. Тему Monaco «tornos» збирає `stores/themes.ts` з теми + схеми + власного фону.
- `stores/` — Pinia: `workspace` (тека, вкладки: file / extension / diff), `ui` (бічна панель, термінал, палітра; зберігається в localStorage), `git`, `themes`, `extensions`.
- `editor/` — `monaco.ts` (воркери, тема warm-smoke), `syntax.ts` (провайдер семантичних токенів), `lsp.ts` (клієнт `monaco.lsp` + наш транспорт), `commands.ts` (усі команди палітри), `icons.ts` (Material Icon Theme), `fuzzy.ts`, `middleClick.ts`.
- `components/` — `App.vue` збирає все й ловить гарячі клавіші (window, фаза захоплення).
- Кольори: токени кіта + власні `--git-*`, `--error-text`, `--match`, `--link` у `styles/main.css`. Теми Zed перевизначають їх у `stores/themes.ts` (`KIT_VARS`). Фони панелей окремо: `--sidebar-bg`, `--editor-bg` (з налаштувань). Світіння панелей `--float-glow` завжди вимкнене (`stores/themes.ts`). Не хардкодити кольори в компонентах.

### Підводні камені
- **Windows**: код має компілюватись і під Windows (`cargo xwin check --target x86_64-pc-windows-msvc --lib`). Unix-речі — під `#[cfg(unix)]` (PTY: `shell_is_idle`, `chmod` у ext_host). Крос-збірка: `src-tauri/.cargo/config.toml` задає `TARGET_CFLAGS=-DLIBWASM_STATIC` — без нього lld-link лишає порожні адреси wasmtime у C-коді tree-sitter, і `.exe` падає на старті.
- **Повідомлення помилок у Rust — англійською** (без локалізації). Українською лише коментарі.
- **WebKitGTK малює рідні елементи темою GTK**, а меню `<select>` не стилізується взагалі. Тому `color-scheme` на `:root`, а замість `<select>` — `components/SelectBox.vue`.
- **Vue LSP** = сервер Vue з розширення + vtsls з плагіном `@vue/typescript-plugin`. `.vue` відкривається в обох (у vtsls з languageId `vue.js` — мови беруться з `vtsls.tsserver.globalPlugins[].languages` від розширень). Сервер Vue шле `tsserver/request` → `TauriTransport` пересилає у vtsls як `typescript.tsserverRequest` і відповідає `tsserver/response`.
- **Семантичні токени від LSP вимкнені** (транспорт викидає `semanticTokensProvider`): підсвітка — лише tree-sitter.
- **Клієнт LSP у Monaco** переводить URI у нижній регістр, шле `rootUri: null` і віддає кожному серверу всі моделі. `TauriTransport` у `editor/lsp.ts` це виправляє. Діагностику (push і pull, `workspace/diagnostic/refresh`, `didSave`) транспорт обробляє сам, повз клієнт: той змішував push із pull і не реагував на refresh. Маркери — власник `lsp:<id>` і `lsp:<id>:pull`. Клієнт не вміє `dispose` — при зміні теки старі сервери просто зупиняються.
- **Пріоритет шаблонів у запитах**: у запитах Zed перемагає пізніший шаблон, у запитах з крейтів tree-sitter — перший (`later_pattern_wins`).
- **Середня кнопка миші** у WebKitGTK вставляє первинне виділення — блокується в `editor/middleClick.ts`.
- Гарячі клавіші, коли фокус у терміналі: шел отримує все, крім списку в `editor/terminalKeys.ts`.

## Що працює
Версія — **лише в `meta.json`** у корені (див. CHANGELOG.md): її беруть `tauri.conf.json` (`"version": "../meta.json"` → .exe, пакети, `getVersion()`), «Про програму», мок і `build.sh`. У `Cargo.toml` і `package.json` версії нема. Своя верхня панель вікна (`components/TitleBar.vue`, `decorations: false`; краї для зміни розміру — невидимі смужки), нижня панель «Проблеми | Термінал» (`components/BottomPanel.vue`, маркери Monaco → `editor/problems.ts`), розділ «Про програму». Налаштування (мова uk/en, тема, кольори коду, фони, тінь, масштаб, редактор, термінал, гарячі клавіші з записом), кнопки внизу бічної панелі й кнопка термінала в рядку стану, автозбереження, форматування при збереженні. Дерево файлів (іконки, git-кольори, створення файлів/тек, контекстне меню), вкладки, Monaco з підсвіткою tree-sitter, Ctrl+P / Ctrl+Shift+P / Ctrl+G, пошук по проєкту, термінал, Git (стейдж, коміт, diff, pull/push), розширення Zed (мови, граматики, теми, мовні сервери через `extension.wasm`), LSP (таблиця в `lsp.rs` + розширення; Vue через vtsls), зміна розміру бічної панелі й термінала.

## Чого ще нема / ідеї
- Старіші версії API розширень Zed (0.0.x–0.5) — зараз лише 0.6–0.7. Налаштування серверів (`get-settings` віддає порожні).
- Іконки з `icon-themes` розширень Zed, сніпети.
- Перейменування/видалення файлів у дереві, drag&drop.
- Вибір і налаштування мовних серверів у налаштуваннях; «Проблеми» для всього проєкту, а не лише відкритих файлів.
