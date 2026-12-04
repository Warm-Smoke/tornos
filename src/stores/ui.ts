// Стан інтерфейсу: бічна панель, палітра, нижня панель (термінал).
import { defineStore } from "pinia";
import { ref, watch } from "vue";

export type SidebarView = "files" | "search" | "git" | "extensions";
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

  const palette = ref<PaletteMode | null>(null);
  /** просимо панель пошуку взяти фокус (лічильник, щоб спрацьовувало щоразу) */
  const focusSearch = ref(0);
  /** просимо відкрити ще один термінал */
  const newTerminal = ref(0);
  /** тека з минулого запуску (для settings.restoreFolder) */
  const lastRoot = ref<string | null>(typeof saved.lastRoot === "string" ? saved.lastRoot : null);

  watch([sidebarWidth, sidebarHidden, panelOpen, panelHeight, lastRoot], () => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          sidebarWidth: sidebarWidth.value,
          sidebarHidden: sidebarHidden.value,
          panelOpen: panelOpen.value,
          panelHeight: panelHeight.value,
          lastRoot: lastRoot.value,
        }),
      );
    } catch {
      // без localStorage просто не запам'ятовуємо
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
    openTerminal() {
      panelOpen.value = true;
      newTerminal.value++;
    },
    showView,
  };
});
