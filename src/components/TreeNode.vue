<script setup lang="ts">
import { ref } from "vue";
import { useWorkspace, type Entry } from "../stores/workspace";

const props = defineProps<{ entry: Entry; depth: number }>();
const ws = useWorkspace();

const expanded = ref(false);
const children = ref<Entry[] | null>(null);

async function toggle() {
  if (!props.entry.isDir) {
    ws.openFile(props.entry.path);
    return;
  }
  expanded.value = !expanded.value;
  if (expanded.value && children.value === null) {
    try {
      children.value = await ws.listDir(props.entry.path);
    } catch (e) {
      ws.error = String(e);
      expanded.value = false;
    }
  }
}
</script>

<template>
  <li>
    <button
      class="row"
      :class="{ active: !entry.isDir && ws.activePath === entry.path }"
      :style="{ paddingLeft: `${0.6 + depth * 0.9}rem` }"
      :title="entry.path"
      @click="toggle"
    >
      <svg v-if="entry.isDir" class="chevron" :class="{ open: expanded }" viewBox="0 0 16 16">
        <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <span v-else class="chevron" />
      <span class="name" :class="{ dir: entry.isDir }">{{ entry.name }}</span>
    </button>
    <ul v-if="expanded && children">
      <TreeNode v-for="c in children" :key="c.path" :entry="c" :depth="depth + 1" />
    </ul>
  </li>
</template>

<style scoped>
ul {
  list-style: none;
  margin: 0;
  padding: 0;
}

.row {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  width: 100%;
  height: 1.75rem;
  padding-right: 0.6rem;
  border: none;
  border-radius: 8px;
  background: none;
  color: var(--gray);
  font: inherit;
  font-size: 0.88rem;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.row:hover {
  background: var(--hover);
  color: var(--gray-light);
}

.row.active {
  background: var(--thumb);
  box-shadow: var(--thumb-shadow);
  color: var(--gray-light);
}

.chevron {
  flex: 0 0 14px;
  width: 14px;
  height: 14px;
  transition: transform 0.15s var(--ease);
}

.chevron.open {
  transform: rotate(90deg);
}

.name {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.name.dir {
  color: var(--gray-light);
}
</style>
