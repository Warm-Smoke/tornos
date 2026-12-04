<script setup lang="ts">
import { computed, ref } from "vue";
import { problems, type Problem, type Severity } from "../editor/problems";
import { useWorkspace } from "../stores/workspace";
import { fileIcon } from "../editor/icons";
import { t } from "../i18n";

const ws = useWorkspace();

const query = ref("");
const show = ref<Record<Severity, boolean>>({ error: true, warning: true, info: true, hint: false });
const collapsed = ref(new Set<string>());

const groups = computed(() => {
  const q = query.value.trim().toLowerCase();
  const map = new Map<string, Problem[]>();
  for (const p of problems.value) {
    if (!show.value[p.severity]) continue;
    if (q && !p.message.toLowerCase().includes(q) && !p.path.toLowerCase().includes(q) && !p.source?.toLowerCase().includes(q)) continue;
    const list = map.get(p.path) ?? [];
    list.push(p);
    map.set(p.path, list);
  }
  return [...map.entries()].map(([path, items]) => ({ path, items }));
});

const rel = (path: string) => (ws.root && path.startsWith(`${ws.root}/`) ? path.slice(ws.root.length + 1) : path);
const name = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const dir = (path: string) => {
  const r = rel(path);
  return r.slice(0, Math.max(0, r.lastIndexOf("/")));
};

function toggle(path: string) {
  const s = new Set(collapsed.value);
  if (s.has(path)) s.delete(path);
  else s.add(path);
  collapsed.value = s;
}

function open(p: Problem) {
  ws.openFile(p.path, { line: p.line, col: p.col });
}

const FILTERS: { id: Severity; label: string }[] = [
  { id: "error", label: "Помилки" },
  { id: "warning", label: "Попередження" },
  { id: "info", label: "Інформація" },
  { id: "hint", label: "Підказки" },
];
</script>

<template>
  <div class="problems">
    <div class="toolbar">
      <input v-model="query" class="input filter" :placeholder="t('Фільтр: текст, файл, джерело')" spellcheck="false" />
      <button
        v-for="f in FILTERS"
        :key="f.id"
        class="chip-btn"
        :class="{ active: show[f.id] }"
        @click="show[f.id] = !show[f.id]"
      >
        <span class="dot" :data-sev="f.id" />{{ t(f.label) }}
      </button>
    </div>

    <div class="list">
      <p v-if="!problems.length" class="empty muted">
        {{ t("Проблем немає. Тут з'являться помилки й попередження з відкритих файлів (від мовних серверів і вбудованих перевірок).") }}
      </p>
      <p v-else-if="!groups.length" class="empty muted">{{ t("Нічого не підходить під фільтр") }}</p>

      <section v-for="g in groups" :key="g.path">
        <button class="file" :title="g.path" @click="toggle(g.path)">
          <svg class="chevron" :class="{ open: !collapsed.has(g.path) }" viewBox="0 0 16 16"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <img class="icon" :src="fileIcon(name(g.path))" alt="" />
          <span class="name">{{ name(g.path) }}</span>
          <span class="dir muted">{{ dir(g.path) }}</span>
          <span class="count num">{{ g.items.length }}</span>
        </button>
        <ul v-if="!collapsed.has(g.path)">
          <li v-for="(p, i) in g.items" :key="i">
            <button class="item" @click="open(p)">
              <span class="sev" :data-sev="p.severity" />
              <span class="msg selectable">{{ p.message }}</span>
              <span v-if="p.source || p.code" class="src muted">{{ p.source }}{{ p.code ? `(${p.code})` : "" }}</span>
              <span class="pos muted num">[{{ p.line }}:{{ p.col }}]</span>
            </button>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.problems {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.toolbar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 2px 6px 6px;
}

.filter {
  width: 16rem;
  height: 1.8rem;
  margin-right: 4px;
  font-size: 0.82rem;
}

.chip-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  height: 1.6rem;
  padding: 0 0.6rem;
  font-size: 0.75rem;
}

.dot,
.sev {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.sev {
  flex: 0 0 8px;
  margin-top: 0.45em;
  align-self: flex-start;
}

[data-sev="error"] {
  background: var(--error-text);
}

[data-sev="warning"] {
  background: var(--git-modified);
}

[data-sev="info"] {
  background: var(--link);
}

[data-sev="hint"] {
  background: var(--gray);
}

.list {
  flex: 1;
  min-height: 0;
  padding: 0 4px 6px;
  overflow: auto;
}

.empty {
  margin: 0.6rem 0.8rem;
  font-size: 0.85rem;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.file,
.item {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  width: 100%;
  border: none;
  border-radius: 8px;
  background: none;
  color: var(--gray-light);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.file:hover,
.item:hover {
  background: var(--hover);
}

.file {
  height: 1.7rem;
  padding: 0 0.4rem;
  font-size: 0.84rem;
}

.chevron {
  flex: 0 0 12px;
  width: 12px;
  height: 12px;
  color: var(--gray);
  transition: transform 0.15s var(--ease);
}

.chevron.open {
  transform: rotate(90deg);
}

.icon {
  flex: 0 0 15px;
  width: 15px;
  height: 15px;
  filter: saturate(0.7);
}

.name {
  font-weight: 550;
}

.dir {
  min-width: 0;
  overflow: hidden;
  font-size: 0.75rem;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.count {
  margin-left: auto;
  padding: 0 6px;
  border-radius: var(--radius-pill);
  background: var(--hover);
  font-size: 0.7rem;
}

.item {
  align-items: flex-start;
  min-height: 1.6rem;
  padding: 0.25rem 0.5rem 0.25rem 2.1rem;
  font-size: 0.82rem;
  line-height: 1.4;
}

.msg {
  flex: 1;
  min-width: 0;
  white-space: pre-wrap;
  word-break: break-word;
}

.src,
.pos {
  flex: 0 0 auto;
  font-size: 0.75rem;
}
</style>
