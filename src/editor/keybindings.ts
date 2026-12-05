// Keybindings: defaults + overrides from settings.
// Combinations are written like in VS Code: "Ctrl+Shift+P", chords separated by a space: "Ctrl+K Ctrl+T".
// The key comes from e.code (the physical key), not e.key: otherwise on the Ukrainian layout
// Ctrl+P arrives as Ctrl+З and nothing fires.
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

/** Commands that work even when the terminal has focus. The shell gets all other keys (Ctrl+W, Ctrl+B…). */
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

/** Event → "Ctrl+Shift+P"; null — only a modifier was pressed */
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

/** "shift+ctrl+p" → "Ctrl+Shift+P" (the same modifier order everywhere) */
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

/** All bindings: sequence → command id */
function table(): Map<string, string> {
  const map = new Map<string, string>();
  const ids = new Set([...Object.keys(DEFAULT_KEYS), ...Object.keys(settings.keybindings)]);
  for (const id of ids) for (const seq of keysFor(id)) map.set(normalize(seq), id);
  return map;
}

/** Who else has this combination (for the conflict warning) */
export function conflictsWith(sequence: string, exceptId: string): string[] {
  const seq = normalize(sequence);
  const ids = new Set([...Object.keys(DEFAULT_KEYS), ...Object.keys(settings.keybindings)]);
  return [...ids].filter((id) => id !== exceptId && keysFor(id).some((s) => normalize(s) === seq));
}

export type Match = { kind: "command"; id: string } | { kind: "chord" } | { kind: "none" };

/**
 * Recognize a key press. `pending` — the first part of a chord, if there was one.
 * Returns a command, "waiting for the second part of a chord" or nothing.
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

/** While a new combination is being recorded in settings, App.vue runs no commands */
export const recordingKeys = ref(false);
