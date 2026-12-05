// All app actions in one place: the palette (Ctrl+Shift+P), keybindings and the keybinding settings take them from here.
import { useWorkspace } from "../stores/workspace";
import { useUi } from "../stores/ui";
import { runEditorAction } from "./instance";
import { t } from "../i18n";

export interface Command {
  id: string;
  /** in Ukrainian (it's the i18n key); display through t(title) */
  title: string;
  /** keys Monaco handles itself (for reference in settings and the palette) */
  native?: string;
  run: () => void;
}

export const commandLabel = (c: Command) => t(c.title);

/** Call only inside a component (needs an active Pinia). */
export function useCommands(): Command[] {
  const ws = useWorkspace();
  const ui = useUi();
  const editor = (id: string) => () => runEditorAction(id);

  return [
    { id: "palette.commands", title: "Палітра команд", run: () => (ui.palette = "commands") },
    { id: "go.file", title: "Перейти: До файлу", run: () => (ui.palette = "files") },
    { id: "go.line", title: "Перейти: До рядка", run: () => (ui.palette = "line") },
    { id: "file.openFolder", title: "Файл: Відкрити папку", run: () => ws.openFolder() },
    { id: "file.new", title: "Файл: Новий файл", run: () => ws.startCreate(false) },
    { id: "file.newFolder", title: "Файл: Нова папка", run: () => ws.startCreate(true) },
    { id: "file.save", title: "Файл: Зберегти", run: () => ws.save() },
    { id: "file.saveAll", title: "Файл: Зберегти все", run: () => ws.saveAll() },
    { id: "file.close", title: "Вкладка: Закрити", run: () => ws.activePath && ws.closeTab(ws.activePath) },
    { id: "view.files", title: "Вигляд: Файли", run: () => ui.showView("files") },
    { id: "view.search", title: "Вигляд: Пошук по проєкту", run: () => ui.showView("search") },
    { id: "view.git", title: "Вигляд: Git", run: () => ui.showView("git") },
    { id: "view.extensions", title: "Вигляд: Розширення", run: () => ui.showView("extensions") },
    { id: "view.sidebar", title: "Вигляд: Показати/сховати бічну панель", run: () => (ui.sidebarHidden = !ui.sidebarHidden) },
    { id: "view.terminal", title: "Вигляд: Показати/сховати термінал", run: () => ui.togglePanel("terminal") },
    { id: "view.problems", title: "Вигляд: Проблеми", run: () => ui.togglePanel("problems") },
    { id: "terminal.new", title: "Термінал: Новий термінал", run: () => ui.openTerminal() },
    { id: "theme.pick", title: "Тема: Вибрати тему", run: () => (ui.palette = "themes") },
    { id: "app.settings", title: "Програма: Налаштування", run: () => ws.openSettings() },
    { id: "app.keybindings", title: "Програма: Гарячі клавіші", run: () => ws.openSettings("keys") },
    { id: "app.about", title: "Програма: Про програму", run: () => ws.openSettings("about") },
    { id: "app.reload", title: "Програма: Перезавантажити вікно", run: () => location.reload() },
    { id: "editor.format", title: "Редактор: Форматувати документ", native: "Shift+Alt+F", run: editor("editor.action.formatDocument") },
    { id: "editor.find", title: "Редактор: Знайти", native: "Ctrl+F", run: editor("actions.find") },
    { id: "editor.replace", title: "Редактор: Замінити", native: "Ctrl+H", run: editor("editor.action.startFindReplaceAction") },
    { id: "editor.comment", title: "Редактор: Закоментувати рядок", native: "Ctrl+/", run: editor("editor.action.commentLine") },
    { id: "editor.foldAll", title: "Редактор: Згорнути все", run: editor("editor.foldAll") },
    { id: "editor.unfoldAll", title: "Редактор: Розгорнути все", run: editor("editor.unfoldAll") },
    { id: "editor.rename", title: "Редактор: Перейменувати символ", native: "F2", run: editor("editor.action.rename") },
    { id: "editor.definition", title: "Редактор: Перейти до визначення", native: "F12", run: editor("editor.action.revealDefinition") },
    { id: "editor.references", title: "Редактор: Знайти посилання", native: "Shift+F12", run: editor("editor.action.goToReferences") },
    { id: "editor.multiCursorDown", title: "Редактор: Курсор нижче", native: "Ctrl+Alt+Down", run: editor("editor.action.insertCursorBelow") },
    { id: "editor.duplicateLine", title: "Редактор: Дублювати рядок", native: "Shift+Alt+Down", run: editor("editor.action.copyLinesDownAction") },
    { id: "editor.moveLineUp", title: "Редактор: Перемістити рядок вгору", native: "Alt+Up", run: editor("editor.action.moveLinesUpAction") },
    { id: "editor.moveLineDown", title: "Редактор: Перемістити рядок вниз", native: "Alt+Down", run: editor("editor.action.moveLinesDownAction") },
  ];
}
