// Themes: the built-in Warm Smoke + themes from Zed extensions.
// What the user sees is made of three parts:
//   UI theme (panel and editor colors)   — settings.appearance.theme
//   code colors (tokens)                 — settings.appearance.codeColors
//   custom backgrounds, scale            — settings.appearance.*
// Monaco gets one theme "tornos", the Floating Material kit gets CSS variables on <html>.
import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { monaco, WARM_SMOKE_EDITOR_COLORS } from "../editor/monaco";
import { CODE_SCHEMES, schemeById, type TokenStyle } from "../editor/codeSchemes";
import { settings } from "../settings";

export interface Theme {
  id: string;
  name: string;
  appearance: "dark" | "light";
  source: string;
  colors: Record<string, string>;
  cursor: string | null;
  selection: string | null;
  tokens: Record<string, TokenStyle>;
}

export const BUILTIN_ID = "warm-smoke";
export const MONACO_THEME = "tornos";

const BUILTIN: Theme = {
  id: BUILTIN_ID,
  name: "Warm Smoke",
  appearance: "dark",
  source: "built-in",
  colors: {},
  cursor: null,
  selection: null,
  tokens: CODE_SCHEMES[0].tokens,
};

/** "#rgb" / "#rrggbbaa" → "rrggbb" for Monaco rules (no alpha and no # there) */
const hex6 = (c?: string | null) => {
  if (!c) return undefined;
  let h = c.replace("#", "");
  if (h.length === 3 || h.length === 4) h = [...h.slice(0, 3)].map((x) => x + x).join("");
  return h.slice(0, 6);
};

/** A full color for Monaco: "#rrggbb" or "#rrggbbaa" */
const full = (c?: string | null) => {
  if (!c) return undefined;
  const h = c.replace("#", "");
  return h.length === 3 || h.length === 4 ? `#${[...h].map((x) => x + x).join("")}` : `#${h}`;
};

function editorColors(t: Theme): Record<string, string | undefined> {
  if (t.id === BUILTIN_ID) return { ...WARM_SMOKE_EDITOR_COLORS };
  const c = t.colors;
  return {
    "editor.background": full(c["editor.background"]),
    "editor.foreground": full(c["editor.foreground"] ?? c["text"]),
    "editorLineNumber.foreground": full(c["editor.line_number"]),
    "editorLineNumber.activeForeground": full(c["editor.active_line_number"]),
    "editor.lineHighlightBackground": full(c["editor.active_line.background"]),
    "editor.lineHighlightBorder": "#00000000",
    "editor.selectionBackground": full(t.selection),
    "editorCursor.foreground": full(t.cursor),
    "editorIndentGuide.background1": full(c["editor.indent_guide"]),
    "editorIndentGuide.activeBackground1": full(c["editor.indent_guide_active"]),
    "editorGutter.background": full(c["editor.gutter.background"] ?? c["editor.background"]),
    "editorWidget.background": full(c["elevated_surface.background"]),
    "editorWidget.border": full(c["border"]),
    "editorSuggestWidget.background": full(c["elevated_surface.background"]),
    "editorSuggestWidget.border": full(c["border"]),
    "editorSuggestWidget.selectedBackground": full(c["element.selected"]),
    "editorHoverWidget.background": full(c["elevated_surface.background"]),
    "editorHoverWidget.border": full(c["border"]),
    "editor.findMatchBackground": full(c["search.active_match_background"]),
    "editor.findMatchHighlightBackground": full(c["search.match_background"]),
    "editor.wordHighlightBackground": full(c["editor.document_highlight.read_background"]),
    "editor.wordHighlightStrongBackground": full(c["editor.document_highlight.write_background"]),
    "scrollbarSlider.background": full(c["scrollbar.thumb.background"]),
    "scrollbarSlider.hoverBackground": full(c["scrollbar.thumb.hover_background"]),
    "scrollbarSlider.activeBackground": full(c["scrollbar.thumb.active_background"]),
    "minimap.background": full(c["editor.background"]),
    "editorError.foreground": full(c["error"]),
    "editorWarning.foreground": full(c["warning"]),
    "editorInfo.foreground": full(c["info"]),
  };
}

function monacoTheme(t: Theme): monaco.editor.IStandaloneThemeData {
  const scheme = schemeById(settings.appearance.codeColors);
  const tokens = scheme?.tokens ?? t.tokens;
  const colors = editorColors(t);
  if (scheme?.foreground) colors["editor.foreground"] = scheme.foreground;

  // git change marks in the minimap and scrollbar (editor/gitGutter.ts): the same colors as the --git-* CSS variables
  const css = getComputedStyle(document.documentElement);
  for (const kind of ["added", "modified", "deleted"]) {
    colors[`tornosGit.${kind}`] = css.getPropertyValue(`--git-${kind}`).trim() || undefined;
  }

  // custom editor background: both the editor and the margins around it
  const bg = settings.appearance.editorBackground;
  if (bg) {
    for (const k of ["editor.background", "editorGutter.background", "minimap.background"]) colors[k] = bg;
  }

  return {
    base: t.appearance === "light" ? "vs" : "vs-dark",
    inherit: true,
    rules: Object.entries(tokens).map(([token, s]) => ({
      token,
      foreground: hex6(s.color),
      fontStyle: [s.italic && "italic", s.bold && "bold", s.underline && "underline"].filter(Boolean).join(" ") || undefined,
    })),
    colors: Object.fromEntries(Object.entries(colors).filter(([, v]) => v)) as Record<string, string>,
  };
}

/** Kit tokens a theme overrides: token → Zed keys in order */
const KIT_VARS: Record<string, string[]> = {
  "--color-bg-deep": ["background"],
  "--color-bg-nav": ["editor.background", "panel.background"],
  "--color-bg": ["surface.background", "panel.background"],
  "--float-border": ["border"],
  "--color-text": ["text"],
  "--gray-light": ["text"],
  "--gray": ["text.muted"],
  "--color-accent": ["text.accent"],
  "--hover": ["ghost_element.hover", "element.hover"],
  "--hover-strong": ["ghost_element.active", "element.active"],
  "--thumb": ["ghost_element.selected", "element.selected"],
  "--glass": ["element.background"],
  "--glass-border": ["border.variant"],
  "--danger": ["error"],
  "--error-text": ["error"],
  "--git-modified": ["version_control.modified", "modified"],
  "--git-added": ["version_control.added", "created"],
  "--git-deleted": ["version_control.deleted", "deleted"],
  "--match": ["text.accent"],
  "--link": ["text.accent", "link_text.hover"],
};

/** Variables controlled by settings (not the theme) */
const SETTING_VARS = ["--float-glow", "--sidebar-bg", "--editor-bg"];

function applyCss(t: Theme) {
  const root = document.documentElement;
  const style = root.style;
  for (const name of [...Object.keys(KIT_VARS), ...SETTING_VARS]) style.removeProperty(name);
  root.dataset.appearance = t.appearance;

  if (t.id !== BUILTIN_ID) {
    for (const [name, keys] of Object.entries(KIT_VARS)) {
      const value = keys.map((k) => t.colors[k]).find(Boolean);
      if (value) style.setProperty(name, value);
    }
  }

  const a = settings.appearance;
  // panels without glow: the editor should look tidy
  style.setProperty("--float-glow", "none");
  if (a.appBackground) style.setProperty("--color-bg-deep", a.appBackground);
  if (a.sidebarBackground) style.setProperty("--sidebar-bg", a.sidebarBackground);
  if (a.editorBackground) style.setProperty("--editor-bg", a.editorBackground);

  // scale: the kit is in rem, so the <html> font size is enough
  style.fontSize = a.uiScale === 100 ? "" : `${a.uiScale}%`;
  root.classList.toggle("no-motion", !a.animations);
}

export const useThemes = defineStore("themes", () => {
  const fromExtensions = ref<Theme[]>([]);
  const errors = ref<string[]>([]);
  /** what's on screen now: may be a palette preview that isn't saved yet */
  const previewId = ref<string | null>(null);

  const all = computed(() => [BUILTIN, ...fromExtensions.value]);
  const currentId = computed(() => settings.appearance.theme);
  const shown = computed(() => {
    const id = previewId.value ?? currentId.value;
    return all.value.find((t) => t.id === id) ?? BUILTIN;
  });

  /** The editor background actually visible right now (for the terminal) */
  const editorBackground = computed(
    () => settings.appearance.editorBackground ?? shown.value.colors["editor.background"] ?? WARM_SMOKE_EDITOR_COLORS["editor.background"],
  );

  function render() {
    const t = shown.value;
    // CSS first: the Monaco theme reads the --git-* colors from it
    applyCss(t);
    monaco.editor.defineTheme(MONACO_THEME, monacoTheme(t));
    monaco.editor.setTheme(MONACO_THEME);
  }

  function apply(id: string) {
    previewId.value = null;
    settings.appearance.theme = id;
  }

  function preview(id: string | null) {
    previewId.value = id;
  }

  async function load() {
    try {
      const r = await invoke<{ themes: Theme[]; errors: string[] }>("themes_list");
      fromExtensions.value = r.themes;
      errors.value = r.errors;
    } catch (e) {
      errors.value = [String(e)];
    }
  }

  // any change of theme, scheme or backgrounds — repaint
  watch([shown, () => ({ ...settings.appearance })], render, { immediate: true });

  return { all, currentId, shown, editorBackground, errors, load, apply, preview };
});
