<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { t } from "../i18n";
import { keysFor } from "../editor/keybindings";
import { writeText } from "../editor/clipboard";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useWorkspace, type Entry } from "../stores/workspace";
import { settings } from "../settings";
import TreeNode from "./TreeNode.vue";
import NewEntryInput from "./tree/NewEntryInput.vue";
import ContextMenu, { type MenuItem } from "./ContextMenu.vue";

const ws = useWorkspace();
const entries = ref<Entry[]>([]);
const visible = computed(() => (settings.files.showHidden ? entries.value : entries.value.filter((e) => !e.name.startsWith("."))));

async function load() {
  if (!ws.root) return;
  try {
    entries.value = await ws.listDir(ws.root);
  } catch (e) {
    ws.error = String(e);
  }
}

function refreshAll() {
  load();
  ws.treeVersion++;
}

watch(
  () => ws.root,
  () => {
    ws.selected = null;
    ws.creating = null;
    load();
  },
  { immediate: true },
);
watch(() => (ws.root ? ws.dirVersion[ws.root] : 0), load);

const creatingAtRoot = computed(() => ws.creating && ws.creating.dir === ws.root);

// ───── контекстне меню ─────
const menu = ref<{ x: number; y: number; items: MenuItem[] } | null>(null);

function openMenu(e: MouseEvent, entry: Entry | null) {
  if (!ws.root) return;
  if (entry) ws.selected = entry;
  const dir = entry ? (entry.isDir ? entry.path : parentOf(entry.path)) : ws.root;
  const items: MenuItem[] = [
    { label: t("Новий файл"), hint: keysFor("file.new")[0], action: () => ws.startCreate(false, dir) },
    { label: t("Нова папка"), action: () => ws.startCreate(true, dir) },
  ];
  if (entry) {
    items.push(
      { label: "", separator: true },
      { label: t("Копіювати шлях"), action: () => writeText(entry.path) },
      { label: t("Копіювати відносний шлях"), action: () => writeText(entry.path.slice(ws.root!.length + 1)) },
      { label: t("Показати в теці"), action: () => revealItemInDir(entry.path) },
    );
  }
  menu.value = { x: e.clientX, y: e.clientY, items };
}

const parentOf = (p: string) => p.slice(0, p.lastIndexOf("/"));
</script>

<template>
  <div class="files">
    <header>
      <span class="title" :title="ws.root ?? ''">{{ ws.rootName ?? t("Файли") }}</span>
      <template v-if="ws.root">
        <button class="btn ghost icon small" :title="t('Новий файл')" @click="ws.startCreate(false)">
          <svg viewBox="0 0 16 16"><path d="M9 1.75H4.5A1.25 1.25 0 0 0 3.25 3v10c0 .69.56 1.25 1.25 1.25h4M9 1.75 12.75 5.5M9 1.75V5.5h3.75m0 0V8M12 10.5v4M10 12.5h4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button class="btn ghost icon small" :title="t('Нова папка')" @click="ws.startCreate(true)">
          <svg viewBox="0 0 16 16"><path d="M7.5 13H3a1.25 1.25 0 0 1-1.25-1.25v-7.5C1.75 3.56 2.31 3 3 3h3l1.5 1.5H13c.69 0 1.25.56 1.25 1.25V8M12 10v4.5M9.75 12.25h4.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button class="btn ghost icon small" :title="t('Оновити')" @click="refreshAll">
          <svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
      </template>
      <button class="btn ghost icon small" :title="t('Відкрити папку')" @click="ws.openFolder">
        <svg viewBox="0 0 16 16"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /></svg>
      </button>
    </header>

    <ul v-if="ws.root" class="tree" @contextmenu.self.prevent="openMenu($event, null)">
      <NewEntryInput v-if="creatingAtRoot" :depth="0" />
      <TreeNode v-for="e in visible" :key="e.path" :entry="e" :depth="0" @menu="openMenu" />
    </ul>
    <div v-else class="empty">
      <p class="muted">{{ t("Папку не відкрито") }}</p>
      <button class="btn" @click="ws.openFolder">{{ t("Відкрити папку") }}</button>
    </div>

    <ContextMenu v-if="menu" v-bind="menu" @close="menu = null" />
  </div>
</template>

<style scoped>
.files {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

header {
  display: flex;
  align-items: center;
  gap: 0.1rem;
  padding: 0.5rem 0.5rem 0.3rem 1rem;
}

.title {
  flex: 1;
  overflow: hidden;
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.btn.small {
  width: 1.9rem;
  height: 1.9rem;
}

.btn.small svg {
  width: 16px;
  height: 16px;
}

.tree {
  flex: 1;
  margin: 0;
  padding: 0.2rem 0.5rem 0.8rem;
  overflow: auto;
  list-style: none;
}

.empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.8rem;
  padding: 1rem;
}

.empty p {
  margin: 0;
}
</style>
