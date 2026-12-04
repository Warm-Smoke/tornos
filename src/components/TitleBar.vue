<script setup lang="ts">
// Своя верхня панель вікна замість системної (tauri.conf.json: "decorations": false).
// Тягнути вікно — за будь-яке порожнє місце панелі, подвійний клік — розгорнути.
// Краї вікна для зміни розміру — невидимі смужки по периметру (без системної рамки їх нема).
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useWorkspace } from "../stores/workspace";
import { useUi } from "../stores/ui";
import { keysFor } from "../editor/keybindings";
import { settings } from "../settings";
import { t } from "../i18n";

const ws = useWorkspace();
const ui = useUi();
const win = getCurrentWindow();

const maximized = ref(false);
let unlisten: (() => void) | undefined;

const title = computed(() => {
  const tab = ws.activeTab;
  const file = tab?.kind === "file" ? tab.name : null;
  return [file, ws.rootName].filter(Boolean).join(" — ") || "Warm Smoke Tornos";
});
const quickOpenKeys = computed(() => keysFor("go.file")[0]);

async function syncMaximized() {
  try {
    maximized.value = await win.isMaximized();
  } catch {
    // не в Tauri (dev/mock.html) — нічого страшного
  }
}

/** Тягнемо вікно лише за «порожнє» місце: не за кнопки й не за поле пошуку */
function onDown(e: MouseEvent) {
  if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
  if (e.detail === 2) {
    win.toggleMaximize();
    return;
  }
  win.startDragging().catch(() => {});
}

type Dir = "North" | "South" | "East" | "West" | "NorthEast" | "NorthWest" | "SouthEast" | "SouthWest";
const EDGES: { dir: Dir; cls: string }[] = [
  { dir: "North", cls: "n" },
  { dir: "South", cls: "s" },
  { dir: "East", cls: "e" },
  { dir: "West", cls: "w" },
  { dir: "NorthEast", cls: "ne" },
  { dir: "NorthWest", cls: "nw" },
  { dir: "SouthEast", cls: "se" },
  { dir: "SouthWest", cls: "sw" },
];

function resize(e: MouseEvent, dir: Dir) {
  if (e.button !== 0) return;
  e.preventDefault();
  win.startResizeDragging(dir).catch(() => {});
}

onMounted(async () => {
  await syncMaximized();
  try {
    unlisten = await win.onResized(syncMaximized);
  } catch {
    // mock
  }
});
onBeforeUnmount(() => unlisten?.());
</script>

<template>
  <template v-if="!settings.appearance.nativeTitlebar">
    <header class="titlebar" @mousedown="onDown">
      <div class="brand">
        <svg class="logo" viewBox="0 0 24 24" aria-hidden="true">
          <!-- верстат (tornos) + тепла цятка диму -->
          <rect x="3" y="15" width="18" height="4" rx="1.5" fill="currentColor" opacity="0.35" />
          <path d="M6 15V9.5a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3V15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          <circle cx="12" cy="11" r="2" fill="currentColor" />
          <path d="M14.5 4c.8-.9 2.2-1 3-.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.55" />
        </svg>
        <span class="name">Tornos</span>
      </div>

      <button class="center" :title="t('Перейти: До файлу')" @click="ui.palette = 'files'">
        <svg viewBox="0 0 16 16"><path d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.3 10.3l3.2 3.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" /></svg>
        <span class="title">{{ title }}</span>
        <kbd v-if="quickOpenKeys">{{ quickOpenKeys }}</kbd>
      </button>

      <div class="controls">
        <button class="ctl" :title="t('Згорнути')" @click="win.minimize()">
          <svg viewBox="0 0 16 16"><path d="M3.5 8h9" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" /></svg>
        </button>
        <button class="ctl" :title="maximized ? t('Відновити') : t('Розгорнути')" @click="win.toggleMaximize()">
          <svg v-if="!maximized" viewBox="0 0 16 16"><rect x="3.5" y="3.5" width="9" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" /></svg>
          <svg v-else viewBox="0 0 16 16"><path d="M5.5 5.5V4.5a1.5 1.5 0 0 1 1.5-1.5h4.5A1.5 1.5 0 0 1 13 4.5V9a1.5 1.5 0 0 1-1.5 1.5h-1" fill="none" stroke="currentColor" stroke-width="1.3" /><rect x="3" y="5.5" width="7.5" height="7.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3" /></svg>
        </button>
        <button class="ctl close" :title="t('Закрити')" @click="win.close()">
          <svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7m0-7l-7 7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" /></svg>
        </button>
      </div>
    </header>

    <div v-if="!maximized" class="edges" aria-hidden="true">
      <div v-for="e in EDGES" :key="e.cls" class="edge" :class="e.cls" @mousedown="resize($event, e.dir)" />
    </div>
  </template>
</template>

<style scoped>
.titlebar {
  position: relative;
  display: grid;
  flex: 0 0 auto;
  grid-template-columns: 1fr minmax(0, auto) 1fr;
  align-items: center;
  gap: 1rem;
  height: 40px;
  padding: 0 6px 0 14px;
  user-select: none;
}

.brand {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  color: var(--gray);
}

.logo {
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  color: var(--gray-light);
}

.name {
  font-size: 0.85rem;
  font-weight: 650;
  letter-spacing: 0.02em;
}

/* «командний центр» посередині: назва файлу й проєкту, клік — швидке відкриття */
.center {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  width: min(480px, 40vw);
  height: 26px;
  padding: 0 0.6rem;
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-sm);
  background: var(--glass);
  color: var(--gray);
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.center:hover {
  background: var(--hover);
  color: var(--gray-light);
}

.center svg {
  flex: 0 0 13px;
  width: 13px;
  height: 13px;
}

.title {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

kbd {
  flex: 0 0 auto;
  padding: 0 0.35rem;
  border: 1px solid var(--glass-border);
  border-radius: 5px;
  font-family: var(--font);
  font-size: 0.7rem;
}

.controls {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
}

.ctl {
  display: grid;
  place-items: center;
  width: 34px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: none;
  color: var(--gray);
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.ctl svg {
  width: 15px;
  height: 15px;
}

.ctl:hover {
  background: var(--hover);
  color: var(--gray-light);
}

.ctl.close:hover {
  background: var(--danger);
  color: #fff;
}

/* невидимі смужки по краях вікна для зміни розміру */
.edge {
  position: fixed;
  z-index: 2000;
}

.n,
.s {
  left: 8px;
  right: 8px;
  height: 5px;
}

.n {
  top: 0;
  cursor: n-resize;
}

.s {
  bottom: 0;
  cursor: s-resize;
}

.e,
.w {
  top: 8px;
  bottom: 8px;
  width: 5px;
}

.e {
  right: 0;
  cursor: e-resize;
}

.w {
  left: 0;
  cursor: w-resize;
}

.ne,
.nw,
.se,
.sw {
  width: 10px;
  height: 10px;
}

.ne {
  top: 0;
  right: 0;
  cursor: ne-resize;
}

.nw {
  top: 0;
  left: 0;
  cursor: nw-resize;
}

.se {
  right: 0;
  bottom: 0;
  cursor: se-resize;
}

.sw {
  bottom: 0;
  left: 0;
  cursor: sw-resize;
}
</style>
