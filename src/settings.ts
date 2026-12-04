// Налаштування IDE. Звичайний reactive-об'єкт (не Pinia): його читають і модулі поза компонентами
// (переклад t(), гарячі клавіші, Monaco). Зберігається в localStorage, нові поля беруться з DEFAULTS.
import { reactive, watch } from "vue";

export type Language = "uk" | "en";

export const DEFAULTS = {
  language: "uk" as Language,
  /** відкривати теку з минулого разу */
  restoreFolder: true,

  appearance: {
    /** id теми інтерфейсу: "warm-smoke" або "<розширення>/<назва>" */
    theme: "warm-smoke",
    /** кольори коду: "theme" — як у теми, або id схеми з editor/codeSchemes.ts */
    codeColors: "theme",
    /** світіння навколо плаваючих панелей */
    panelShadow: false,
    /** системна рамка вікна замість своєї верхньої панелі */
    nativeTitlebar: false,
    /** власні фони; null — як у теми */
    appBackground: null as string | null,
    sidebarBackground: null as string | null,
    editorBackground: null as string | null,
    /** масштаб інтерфейсу, % */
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

  /** id команди → свої комбінації; [] — без клавіш. Немає ключа — як за замовчуванням. */
  keybindings: {} as Record<string, string[]>,
};

export type Settings = typeof DEFAULTS;

const STORAGE_KEY = "tornos.settings";

/** Збережене поверх DEFAULTS: нові поля з'являються, зайві й не того типу — відкидаються. */
function merge<T>(defaults: T, saved: unknown): T {
  if (saved === undefined || saved === null) return structuredClone(defaults);
  if (typeof defaults !== "object" || defaults === null) {
    return (typeof saved === typeof defaults || defaults === null ? saved : defaults) as T;
  }
  if (typeof saved !== "object" || Array.isArray(saved)) return structuredClone(defaults);
  // keybindings — довільні ключі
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
      // без localStorage налаштування живуть до перезапуску
    }
  },
  { deep: true },
);

/** Повернути розділ (або все) до замовчувань. */
export function resetSettings(section?: keyof Settings) {
  const fresh = structuredClone(DEFAULTS);
  if (section) (settings as Record<string, unknown>)[section] = fresh[section];
  else Object.assign(settings, fresh);
}
