<script setup lang="ts">
import { ref, watch } from "vue";
import { useWorkspace, type Entry } from "../stores/workspace";
import TreeNode from "./TreeNode.vue";

const ws = useWorkspace();
const entries = ref<Entry[]>([]);

async function load() {
  if (!ws.root) return;
  try {
    entries.value = await ws.listDir(ws.root);
  } catch (e) {
    ws.error = String(e);
  }
}

watch(() => ws.root, load, { immediate: true });
</script>

<template>
  <div class="files">
    <header>
      <span class="title" :title="ws.root ?? ''">{{ ws.rootName ?? "Explorer" }}</span>
      <button class="btn ghost icon small" title="Оновити" :disabled="!ws.root" @click="load">
        <svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <button class="btn ghost icon small" title="Відкрити папку (Ctrl+O)" @click="ws.openFolder">
        <svg viewBox="0 0 16 16"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /></svg>
      </button>
    </header>

    <ul v-if="ws.root" class="tree">
      <TreeNode v-for="e in entries" :key="e.path" :entry="e" :depth="0" />
    </ul>
    <div v-else class="empty">
      <p class="muted">Папку не відкрито</p>
      <button class="btn" @click="ws.openFolder">Відкрити папку</button>
    </div>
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
  gap: 0.25rem;
  padding: 0.6rem 0.6rem 0.4rem 1rem;
}

.title {
  flex: 1;
  overflow: hidden;
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.btn.small {
  width: 2rem;
  height: 2rem;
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
