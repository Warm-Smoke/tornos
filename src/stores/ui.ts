// UI state: sidebar, palette, bottom panel (terminal).
import { defineStore } from "pinia";
import { ref, watch } from "vue";

export type SidebarView = "files" | "search" | "git" | "extensions";
export type PanelView = "terminal" | "problems";
export type PaletteMode = "files" | "commands" | "line" | "themes";

const STORAGE_KEY = "tornos.ui";

export const SIDEBAR = { default: 280, min: 200, max: 720 };
export const PANEL = { default: 280, min: 120 };

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

const clamp = (v: unknown, min: number, max: number, fallback: number) =>
  Math.min(max, Math.max(min, Number(v) || fallback));

export const useUi = defineStore("ui", () => {
  const saved = load();

  const sidebarView = ref<SidebarView>("files");
  const sidebarWidth = ref(clamp(saved.sidebarWidth, SIDEBAR.min, SIDEBAR.max, SIDEBAR.default));
  const sidebarHidden = ref(saved.sidebarHidden === true);

  const panelOpen = ref(saved.panelOpen === true);
  const panelHeight = ref(clamp(saved.panelHeight, PANEL.min, 2000, PANEL.default));
  /** what the bottom panel shows */
  const panelView = ref<PanelView>(saved.panelView === "problems" ? "problems" : "terminal");

  const palette = ref<PaletteMode | null>(null);
  /** asks the search panel to take focus (a counter, so it fires every time) */
  const focusSearch = ref(0);
  /** asks to open one more terminal */
  const newTerminal = ref(0);
  /** the folder from the last start (for settings.restoreFolder) */
  const lastRoot = ref<string | null>(typeof saved.lastRoot === "string" ? saved.lastRoot : null);

  watch([sidebarWidth, sidebarHidden, panelOpen, panelHeight, lastRoot, panelView], () => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          sidebarWidth: sidebarWidth.value,
          sidebarHidden: sidebarHidden.value,
          panelOpen: panelOpen.value,
          panelHeight: panelHeight.value,
          lastRoot: lastRoot.value,
          panelView: panelView.value,
        }),
      );
    } catch {
      // without localStorage we just don't remember
    }
  });

  function showView(view: SidebarView) {
    sidebarView.value = view;
    sidebarHidden.value = false;
    if (view === "search") focusSearch.value++;
  }

  return {
    sidebarView,
    sidebarWidth,
    sidebarHidden,
    panelOpen,
    panelHeight,
    palette,
    focusSearch,
    newTerminal,
    lastRoot,
    panelView,
    openTerminal() {
      panelView.value = "terminal";
      panelOpen.value = true;
      newTerminal.value++;
    },
    /** button/key for a panel tab: open it, and if it's already on screen — hide the panel */
    togglePanel(view: PanelView) {
      if (panelOpen.value && panelView.value === view) panelOpen.value = false;
      else {
        panelView.value = view;
        panelOpen.value = true;
      }
    },
    showView,
  };
});
