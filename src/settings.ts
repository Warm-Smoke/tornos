// IDE settings. A plain reactive object (not Pinia): modules outside components read it too
// (translation t(), keybindings, Monaco). Persisted in localStorage, new fields come from DEFAULTS.
import { reactive, watch } from "vue";

export type Language = "uk" | "en";

export const DEFAULTS = {
  language: "uk" as Language,
  /** reopen the folder from last time */
  restoreFolder: true,

  appearance: {
    /** UI theme id: "warm-smoke" or "<extension>/<name>" */
    theme: "warm-smoke",
    /** code colors: "theme" — as in the theme, or a scheme id from editor/codeSchemes.ts */
    codeColors: "theme",
    /** custom backgrounds; null — as in the theme */
    appBackground: null as string | null,
    sidebarBackground: null as string | null,
    editorBackground: null as string | null,
    /** UI scale, % */
    uiScale: 100,
    animations: true,
  },

  editor: {
    fontFamily: "",
    fontSize: 14,
    lineHeight: 22,
    tabSize: 4,
    insertSpaces: true,
    wordWrap: false,
    minimap: false,
    lineNumbers: "on" as "on" | "relative" | "off",
    renderWhitespace: "none" as "none" | "boundary" | "all",
    cursorStyle: "line" as "line" | "block" | "underline",
    cursorBlinking: "smooth" as "smooth" | "blink" | "phase" | "solid",
    smoothScrolling: true,
    stickyScroll: true,
    bracketPairs: true,
    ligatures: true,
    formatOnSave: false,
    autoSave: "off" as "off" | "afterDelay" | "onFocusChange",
  },

  files: {
    showHidden: true,
  },

  terminal: {
    fontSize: 13,
    cursorStyle: "bar" as "bar" | "block" | "underline",
    cursorBlink: true,
  },

  /** command id → custom combinations; [] — no keys. No key — the default. */
  keybindings: {} as Record<string, string[]>,
};

export type Settings = typeof DEFAULTS;

const STORAGE_KEY = "tornos.settings";

/** Saved values over DEFAULTS: new fields appear, extra ones and wrong types are dropped. */
function merge<T>(defaults: T, saved: unknown): T {
  if (saved === undefined || saved === null) return structuredClone(defaults);
  if (typeof defaults !== "object" || defaults === null) {
    return (typeof saved === typeof defaults || defaults === null ? saved : defaults) as T;
  }
  if (typeof saved !== "object" || Array.isArray(saved)) return structuredClone(defaults);
  // keybindings — arbitrary keys
  if (Object.keys(defaults).length === 0) return structuredClone(saved) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(defaults as Record<string, unknown>)) {
    out[k] = merge(v, (saved as Record<string, unknown>)[k]);
  }
  return out as T;
}

function load(): Settings {
  try {
    return merge(DEFAULTS, JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export const settings = reactive(load());

watch(
  settings,
  () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // without localStorage settings live until restart
    }
  },
  { deep: true },
);

/** Reset a section (or everything) to defaults. */
export function resetSettings(section?: keyof Settings) {
  const fresh = structuredClone(DEFAULTS);
  if (section) (settings as Record<string, unknown>)[section] = fresh[section];
  else Object.assign(settings, fresh);
}
