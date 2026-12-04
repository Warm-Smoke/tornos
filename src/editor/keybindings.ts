// Гарячі клавіші: значення за замовчуванням + перевизначення з налаштувань.
// Комбінації записуємо як у VSCode: "Ctrl+Shift+P", акорди через пробіл: "Ctrl+K Ctrl+T".
// Клавішу беремо з e.code (фізична клавіша), а не з e.key: інакше на українській розкладці
// Ctrl+P приходить як Ctrl+З і нічого не спрацьовує.
import { ref } from "vue";
import { settings } from "../settings";

export const DEFAULT_KEYS: Record<string, string[]> = {
  "palette.commands": ["Ctrl+Shift+P", "F1"],
  "go.file": ["Ctrl+P"],
  "go.line": ["Ctrl+G"],
  "file.openFolder": ["Ctrl+O"],
  "file.new": ["Ctrl+N"],
  "file.save": ["Ctrl+S"],
  "file.saveAll": ["Ctrl+K S"],
  "file.close": ["Ctrl+W"],
  "view.files": ["Ctrl+Shift+E"],
  "view.search": ["Ctrl+Shift+F"],
  "view.git": ["Ctrl+Shift+G"],
  "view.extensions": ["Ctrl+Shift+X"],
  "view.sidebar": ["Ctrl+B"],
  "view.terminal": ["Ctrl+`"],
  "view.problems": ["Ctrl+Shift+M"],
  "terminal.new": ["Ctrl+Shift+`"],
  "theme.pick": ["Ctrl+K Ctrl+T"],
  "app.settings": ["Ctrl+,"],
};

/** Команди, що працюють і коли фокус у терміналі. Решту клавіш отримує шел (Ctrl+W, Ctrl+B…). */
const IN_TERMINAL = new Set([
  "palette.commands",
  "go.file",
  "view.terminal",
  "view.problems",
  "terminal.new",
  "view.files",
  "view.search",
  "view.git",
  "view.extensions",
  "app.settings",
]);

const CODE_NAMES: Record<string, string> = {
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Space: "Space",
  Enter: "Enter",
  NumpadEnter: "Enter",
  Escape: "Escape",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
};

const MODS = ["Ctrl", "Shift", "Alt", "Meta"];

/** Подія → "Ctrl+Shift+P"; null — натиснули лише модифікатор */
export function comboFromEvent(e: KeyboardEvent): string | null {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph"].includes(e.key)) return null;
  const code = e.code;
  const key = code.startsWith("Key")
    ? code.slice(3)
    : code.startsWith("Digit")
      ? code.slice(5)
      : /^F\d{1,2}$/.test(code)
        ? code
        : code.startsWith("Numpad")
          ? `Num${code.slice(6)}`
          : (CODE_NAMES[code] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key));
  const mods = [e.ctrlKey && "Ctrl", e.shiftKey && "Shift", e.altKey && "Alt", e.metaKey && "Meta"].filter(Boolean);
  return [...mods, key].join("+");
}

/** "shift+ctrl+p" → "Ctrl+Shift+P" (порядок модифікаторів однаковий скрізь) */
export function normalize(sequence: string): string {
  return sequence
    .trim()
    .split(/\s+/)
    .map((combo) => {
      const parts = combo.split("+").filter(Boolean);
      const mods = MODS.filter((m) => parts.some((p) => p.toLowerCase() === m.toLowerCase()));
      const key = parts.find((p) => !MODS.some((m) => m.toLowerCase() === p.toLowerCase())) ?? "";
      return [...mods, key.length === 1 ? key.toUpperCase() : key].join("+");
    })
    .join(" ");
}

export function keysFor(id: string): string[] {
  return settings.keybindings[id] ?? DEFAULT_KEYS[id] ?? [];
}

export function isCustomized(id: string) {
  return id in settings.keybindings;
}

/** Усі прив'язки: послідовність → id команди */
function table(): Map<string, string> {
  const map = new Map<string, string>();
  const ids = new Set([...Object.keys(DEFAULT_KEYS), ...Object.keys(settings.keybindings)]);
  for (const id of ids) for (const seq of keysFor(id)) map.set(normalize(seq), id);
  return map;
}

/** Хто ще має цю комбінацію (для попередження про конфлікт) */
export function conflictsWith(sequence: string, exceptId: string): string[] {
  const seq = normalize(sequence);
  const ids = new Set([...Object.keys(DEFAULT_KEYS), ...Object.keys(settings.keybindings)]);
  return [...ids].filter((id) => id !== exceptId && keysFor(id).some((s) => normalize(s) === seq));
}

export type Match = { kind: "command"; id: string } | { kind: "chord" } | { kind: "none" };

/**
 * Розпізнати натискання. `pending` — перша частина акорду, якщо вона вже була.
 * Повертає команду, «чекаємо другу частину акорду» або нічого.
 */
export function match(e: KeyboardEvent, pending: string | null, inTerminal: boolean): { result: Match; combo: string | null } {
  const combo = comboFromEvent(e);
  if (!combo) return { result: { kind: "none" }, combo };
  const seq = pending ? `${pending} ${combo}` : combo;
  const t = table();
  const id = t.get(seq);
  if (id) {
    if (inTerminal && !IN_TERMINAL.has(id)) return { result: { kind: "none" }, combo };
    return { result: { kind: "command", id }, combo };
  }
  if (!pending && !inTerminal && [...t.keys()].some((k) => k.startsWith(`${seq} `))) {
    return { result: { kind: "chord" }, combo };
  }
  return { result: { kind: "none" }, combo };
}

/** Поки в налаштуваннях записують нову комбінацію, App.vue не виконує команди */
export const recordingKeys = ref(false);
