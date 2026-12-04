<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useWorkspace } from "./stores/workspace";
import SideBar from "./components/SideBar.vue";
import TabBar from "./components/TabBar.vue";
import EditorPane from "./components/EditorPane.vue";

const ws = useWorkspace();

// ───── ширина лівої панелі: тягнути за край, подвійний клік — скинути, Ctrl+B — сховати ─────
const DEFAULT_WIDTH = 280;
const MIN_WIDTH = 200;
const MAX_WIDTH = 720;
const STORAGE_KEY = "tornos.sidebar";

function loadSidebar() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return {
      width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Number(saved.width) || DEFAULT_WIDTH)),
      hidden: saved.hidden === true,
    };
  } catch {
    return { width: DEFAULT_WIDTH, hidden: false };
  }
}

const saved = loadSidebar();
const sidebarWidth = ref(saved.width);
const sidebarHidden = ref(saved.hidden);
const resizing = ref(false);

watch([sidebarWidth, sidebarHidden], () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ width: sidebarWidth.value, hidden: sidebarHidden.value }));
  } catch {
    // без localStorage просто не запам'ятовуємо
  }
});

function startResize(e: PointerEvent) {
  const handle = e.currentTarget as HTMLElement;
  handle.setPointerCapture(e.pointerId);
  resizing.value = true;
  const startX = e.clientX;
  const startWidth = sidebarHidden.value ? 0 : sidebarWidth.value;

  const move = (ev: PointerEvent) => {
    const w = startWidth + ev.clientX - startX;
    // протягнули сильно вліво — ховаємо, як у VSCode
    if (w < MIN_WIDTH - 80) {
      sidebarHidden.value = true;
      return;
    }
    sidebarHidden.value = false;
    sidebarWidth.value = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w), window.innerWidth - 320);
  };
  const up = () => {
    resizing.value = false;
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", up);
    handle.removeEventListener("pointercancel", up);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", up);
  handle.addEventListener("pointercancel", up);
}

function resetSidebar() {
  sidebarWidth.value = DEFAULT_WIDTH;
  sidebarHidden.value = false;
}

// ───── гарячі клавіші поза редактором (у самому Monaco Ctrl+S ловить EditorPane) ─────
function onKey(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey)) return;
  const key = e.key.toLowerCase();
  if (key === "o") {
    e.preventDefault();
    ws.openFolder();
  } else if (key === "s") {
    e.preventDefault();
    ws.save();
  } else if (key === "w" && ws.activePath) {
    e.preventDefault();
    ws.closeTab(ws.activePath);
  } else if (key === "b") {
    e.preventDefault();
    sidebarHidden.value = !sidebarHidden.value;
  }
}

onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));
</script>

<template>
  <div
    class="layout"
    :class="{ resizing, 'no-sidebar': sidebarHidden }"
    :style="{ '--sidebar': `${sidebarWidth}px` }"
  >
    <SideBar v-show="!sidebarHidden" class="stagger" style="--i: 0" />
    <div
      class="splitter"
      role="separator"
      aria-orientation="vertical"
      title="Тягни, щоб змінити ширину · подвійний клік — скинути · Ctrl+B — сховати"
      @pointerdown.prevent="startResize"
      @dblclick="resetSidebar"
    />
    <main class="editor floating stagger" style="--i: 1">
      <TabBar />
      <EditorPane />
    </main>
  </div>
</template>

<style scoped>
.layout {
  display: grid;
  grid-template-columns: var(--sidebar) 10px minmax(0, 1fr);
  height: 100vh;
  padding: 10px;
  box-sizing: border-box;
}

.layout.no-sidebar {
  grid-template-columns: 0 10px minmax(0, 1fr);
}

/* поки тягнемо: курсор скрізь «↔», а Monaco й інші не перехоплюють мишу */
.layout.resizing {
  cursor: col-resize;
}

.layout.resizing > :not(.splitter) {
  pointer-events: none;
  user-select: none;
}

/* ручка в проміжку між панелями: тонка смужка, видно при наведенні */
.splitter {
  position: relative;
  cursor: col-resize;
  touch-action: none;
}

.splitter::after {
  content: "";
  position: absolute;
  top: 50%;
  left: 50%;
  width: 4px;
  height: 48px;
  border-radius: var(--radius-pill);
  background: var(--float-border);
  opacity: 0;
  transform: translate(-50%, -50%);
  transition:
    opacity 0.15s ease,
    height 0.2s var(--ease);
}

.splitter:hover::after,
.resizing .splitter::after {
  opacity: 1;
}

.resizing .splitter::after {
  height: 96px;
  background: var(--gray);
}

.editor {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
</style>
