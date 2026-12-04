<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useUi, SIDEBAR, PANEL } from "./stores/ui";
import { useThemes } from "./stores/themes";
import { useWorkspace } from "./stores/workspace";
import { initLsp, setLspRoot } from "./editor/lsp";
import { useGit } from "./stores/git";
import { useCommands } from "./editor/commands";
import { match, recordingKeys } from "./editor/keybindings";
import { settings } from "./settings";
import { t } from "./i18n";
import SideBar from "./components/SideBar.vue";
import TabBar from "./components/TabBar.vue";
import EditorPane from "./components/EditorPane.vue";
import BottomPanel from "./components/BottomPanel.vue";
import TitleBar from "./components/TitleBar.vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import CommandPalette from "./components/CommandPalette.vue";

const ui = useUi();
const ws = useWorkspace();
const themes = useThemes();
useGit(); // стежить за статусом з самого старту, щоб дерево одразу мало кольори
// тека з минулого разу — ще до того, як змонтується термінал: він стартує вже в ній
if (settings.restoreFolder && ui.lastRoot && !ws.root) ws.root = ui.lastRoot;
const commands = useCommands();
const run = (id: string) => commands.find((c) => c.id === id)?.run();

// ───── перетягування меж: бічна панель (по X) і термінал (по Y) ─────
const resizing = ref<"x" | "y" | null>(null);

function drag(e: PointerEvent, axis: "x" | "y", onMove: (delta: number) => void) {
  const handle = e.currentTarget as HTMLElement;
  handle.setPointerCapture(e.pointerId);
  resizing.value = axis;
  const start = axis === "x" ? e.clientX : e.clientY;
  const move = (ev: PointerEvent) => onMove((axis === "x" ? ev.clientX : ev.clientY) - start);
  const up = () => {
    resizing.value = null;
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", up);
    handle.removeEventListener("pointercancel", up);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", up);
  handle.addEventListener("pointercancel", up);
}

function dragSidebar(e: PointerEvent) {
  const startWidth = ui.sidebarHidden ? 0 : ui.sidebarWidth;
  drag(e, "x", (d) => {
    const w = startWidth + d;
    // протягнули сильно вліво — ховаємо, як у VSCode
    if (w < SIDEBAR.min - 80) {
      ui.sidebarHidden = true;
      return;
    }
    ui.sidebarHidden = false;
    ui.sidebarWidth = Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, w), window.innerWidth - 320);
  });
}

function dragPanel(e: PointerEvent) {
  const startHeight = ui.panelHeight;
  drag(e, "y", (d) => {
    const h = startHeight - d;
    if (h < PANEL.min - 60) {
      ui.panelOpen = false;
      return;
    }
    ui.panelOpen = true;
    ui.panelHeight = Math.min(Math.max(PANEL.min, h), window.innerHeight - 200);
  });
}

function resetSidebar() {
  ui.sidebarWidth = SIDEBAR.default;
  ui.sidebarHidden = false;
}

// термінал створюємо при першому відкритті й далі тримаємо живим (v-show)
const terminalEverOpened = ref(ui.panelOpen);
watch(
  () => ui.panelOpen,
  (open) => open && (terminalEverOpened.value = true),
);

// ───── гарячі клавіші ─────
// Ловимо на window у фазі захоплення: раніше за Monaco і xterm. Таблиця — editor/keybindings.ts.
let chord: string | null = null;
let chordTimer: number | undefined;

function onKey(e: KeyboardEvent) {
  if (recordingKeys.value) return; // у налаштуваннях записують нову комбінацію
  const inTerminal = (e.target as HTMLElement | null)?.closest?.(".xterm") != null;
  const { result, combo } = match(e, chord, inTerminal);

  if (result.kind === "none") {
    // перша частина акорду була, а друга не підійшла — акорд скасовано
    if (chord && combo) chord = null;
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  clearTimeout(chordTimer);
  if (result.kind === "chord") {
    chord = combo;
    chordTimer = window.setTimeout(() => (chord = null), 1500);
    return;
  }
  chord = null;
  run(result.id);
}

// своя верхня панель або системна рамка (налаштування → Вигляд)
watch(
  () => settings.appearance.nativeTitlebar,
  (native) => getCurrentWindow().setDecorations(native).catch(() => {}),
  { immediate: true },
);

// мова сторінки — для перевірки правопису й екранних читалок
watch(
  () => settings.language,
  (lang) => (document.documentElement.lang = lang),
  { immediate: true },
);

// пам'ятаємо теку для наступного запуску
watch(
  () => ws.root,
  (root) => root && (ui.lastRoot = root),
);

onMounted(async () => {
  window.addEventListener("keydown", onKey, true);
  themes.load();
  await initLsp((path, at) => ws.openFile(path, at));
  watch(() => ws.root, setLspRoot, { immediate: true });
});
onBeforeUnmount(() => window.removeEventListener("keydown", onKey, true));
</script>

<template>
  <div class="app">
  <TitleBar />
  <div
    class="layout"
    :class="{ 'under-titlebar': !settings.appearance.nativeTitlebar, resizing, 'resizing-x': resizing === 'x', 'resizing-y': resizing === 'y', 'no-sidebar': ui.sidebarHidden }"
    :style="{ '--sidebar': `${ui.sidebarWidth}px` }"
  >
    <SideBar v-show="!ui.sidebarHidden" class="stagger" style="--i: 0" />
    <div
      class="splitter x"
      role="separator"
      aria-orientation="vertical"
      :title="t('Тягни, щоб змінити ширину · подвійний клік — скинути · Ctrl+B — сховати')"
      @pointerdown.prevent="dragSidebar"
      @dblclick="resetSidebar"
    />
    <div class="main">
      <main class="editor floating stagger" style="--i: 1">
        <TabBar />
        <EditorPane />
      </main>
      <template v-if="terminalEverOpened">
        <div
          v-show="ui.panelOpen"
          class="splitter y"
          role="separator"
          aria-orientation="horizontal"
          :title="t('Тягни, щоб змінити висоту')"
          @pointerdown.prevent="dragPanel"
          @dblclick="ui.panelHeight = PANEL.default"
        />
        <BottomPanel
          v-show="ui.panelOpen"
          class="terminal"
          :style="{ height: `${ui.panelHeight}px` }"
        />
      </template>
    </div>
    <CommandPalette v-if="ui.palette" :key="ui.palette" />
  </div>
  </div>
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  height: 100vh;
}

.layout {
  display: grid;
  flex: 1;
  grid-template-columns: var(--sidebar) 10px minmax(0, 1fr);
  min-height: 0;
  padding: 10px;
  box-sizing: border-box;
}

/* під своєю верхньою панеллю відступ зверху не потрібен */
.layout.under-titlebar {
  padding-top: 0;
}

.layout.no-sidebar {
  grid-template-columns: 0 10px minmax(0, 1fr);
}

.main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

/* фони панелей можна задати окремо в налаштуваннях (--sidebar-bg, --editor-bg) */
.layout > :deep(.sidebar) {
  background-color: var(--sidebar-bg, var(--color-bg-nav));
}

.editor,
.terminal {
  background-color: var(--editor-bg, var(--color-bg-nav));
}

.editor {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.terminal {
  flex: 0 0 auto;
}

/* поки тягнемо: курсор скрізь «↔/↕», а Monaco, xterm та інші не перехоплюють мишу */
.layout.resizing-x {
  cursor: col-resize;
}

.layout.resizing-y {
  cursor: row-resize;
}

.layout.resizing :deep(*:not(.splitter)) {
  pointer-events: none;
  user-select: none;
}

.layout.resizing :deep(.splitter) {
  pointer-events: auto;
}

/* ручки в проміжках між панелями: тонка смужка, видно при наведенні */
.splitter {
  position: relative;
  touch-action: none;
}

.splitter.x {
  cursor: col-resize;
}

.splitter.y {
  flex: 0 0 10px;
  cursor: row-resize;
}

.splitter::after {
  content: "";
  position: absolute;
  top: 50%;
  left: 50%;
  border-radius: var(--radius-pill);
  background: var(--float-border);
  opacity: 0;
  transform: translate(-50%, -50%);
  transition:
    opacity 0.15s ease,
    width 0.2s var(--ease),
    height 0.2s var(--ease);
}

.splitter.x::after {
  width: 4px;
  height: 48px;
}

.splitter.y::after {
  width: 48px;
  height: 4px;
}

.splitter:hover::after,
.resizing .splitter::after {
  opacity: 1;
}

.resizing-x .splitter.x::after {
  height: 96px;
  background: var(--gray);
}

.resizing-y .splitter.y::after {
  width: 96px;
  background: var(--gray);
}
</style>
