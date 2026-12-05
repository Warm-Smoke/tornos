<script setup lang="ts">
import { nextTick, onMounted, reactive, ref, watch } from "vue";
import { plural as pl, t } from "../i18n";
import { invoke } from "@tauri-apps/api/core";
import { useWorkspace } from "../stores/workspace";
import { useUi } from "../stores/ui";
import { fileIcon } from "../editor/icons";

interface LineMatch {
  line: number;
  col: number;
  len: number;
  preview: string;
  previewStart: number;
}
interface FileMatches {
  path: string;
  rel: string;
  matches: LineMatch[];
}
interface SearchResult {
  files: FileMatches[];
  total: number;
  truncated: boolean;
}

const ws = useWorkspace();
const ui = useUi();

const query = ref("");
const opts = reactive({ caseSensitive: false, regex: false, wholeWord: false });
const result = ref<SearchResult | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
const collapsed = ref(new Set<string>());
const input = ref<HTMLInputElement>();

let seq = 0;
async function search() {
  const q = query.value;
  const id = ++seq;
  if (!q || !ws.root) {
    result.value = null;
    error.value = null;
    return;
  }
  loading.value = true;
  try {
    const r = await invoke<SearchResult>("search_text_cmd", { root: ws.root, options: { query: q, ...opts } });
    if (id !== seq) return;
    result.value = r;
    error.value = null;
    collapsed.value = new Set();
  } catch (e) {
    if (id === seq) error.value = String(e);
  } finally {
    if (id === seq) loading.value = false;
  }
}

let timer: number | undefined;
watch([query, () => ({ ...opts }), () => ws.root], () => {
  clearTimeout(timer);
  timer = window.setTimeout(search, 250);
});

// Ctrl+Shift+F: focus the field and select what was there
watch(
  () => ui.focusSearch,
  async () => {
    await nextTick();
    input.value?.focus();
    input.value?.select();
  },
);
onMounted(() => {
  input.value?.focus();
});

function toggle(path: string) {
  const s = new Set(collapsed.value);
  if (s.has(path)) s.delete(path);
  else s.add(path);
  collapsed.value = s;
}

function open(f: FileMatches, m: LineMatch) {
  ws.openFile(f.path, { line: m.line, col: m.col, len: m.len });
}

const split = (m: LineMatch) => {
  // previewStart/len are in UTF-16 — the same as JS counts, so slice is exact
  const p = m.preview;
  return [p.slice(0, m.previewStart), p.slice(m.previewStart, m.previewStart + m.len), p.slice(m.previewStart + m.len)];
};
const fileName = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1);
const dirName = (rel: string) => rel.slice(0, Math.max(0, rel.lastIndexOf("/")));
</script>

<template>
  <div class="search">
    <div class="top">
      <div class="field">
        <input
          ref="input"
          v-model="query"
          class="input"
          :placeholder="t('Пошук по проєкту')"
          spellcheck="false"
          @keydown.enter="search"
        />
        <div class="toggles">
          <button :class="{ on: opts.caseSensitive }" :title="t('Враховувати регістр')" @click="opts.caseSensitive = !opts.caseSensitive">Aa</button>
          <button :class="{ on: opts.wholeWord }" :title="t('Слово цілком')" @click="opts.wholeWord = !opts.wholeWord"><u>ab</u></button>
          <button :class="{ on: opts.regex }" :title="t('Регулярний вираз')" @click="opts.regex = !opts.regex">.*</button>
        </div>
      </div>
      <p v-if="!ws.root" class="muted note">{{ t("Спершу відкрий папку") }}</p>
      <p v-else-if="error" class="err selectable">{{ error }}</p>
      <p v-else-if="result" class="muted note num">
        {{ loading ? t("Шукаю…") : `${result.total} ${pl(result.total, ["збіг", "збіги", "збігів"], ["match", "matches"])} ${t("у")} ${result.files.length} ${pl(result.files.length, ["файлі", "файлах", "файлах"], ["file", "files"])}` }}
        <span v-if="result.truncated"> · {{ t("показано перші {n}", { n: result.total }) }}</span>
      </p>
    </div>

    <ul v-if="result" class="results">
      <li v-for="f in result.files" :key="f.path">
        <button class="file" @click="toggle(f.path)">
          <svg class="chevron" :class="{ open: !collapsed.has(f.path) }" viewBox="0 0 16 16"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <img class="icon" :src="fileIcon(fileName(f.rel))" alt="" />
          <span class="name">{{ fileName(f.rel) }}</span>
          <span class="dir muted">{{ dirName(f.rel) }}</span>
          <span class="count num">{{ f.matches.length }}</span>
        </button>
        <ul v-if="!collapsed.has(f.path)">
          <li v-for="(m, i) in f.matches" :key="i">
            <button class="match" :title="`${f.rel}:${m.line}`" @click="open(f, m)">
              <span class="ln muted num">{{ m.line }}</span>
              <span class="text">{{ split(m)[0] }}<mark>{{ split(m)[1] }}</mark>{{ split(m)[2] }}</span>
            </button>
          </li>
        </ul>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.search {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.top {
  padding: 0.4rem 0.6rem 0.3rem;
}

.field {
  position: relative;
}

.field .input {
  width: 100%;
  height: 2.2rem;
  padding-right: 5.6rem;
}

.toggles {
  position: absolute;
  top: 50%;
  right: 4px;
  display: flex;
  gap: 2px;
  transform: translateY(-50%);
}

.toggles button {
  width: 1.65rem;
  height: 1.65rem;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: none;
  color: var(--gray);
  font: inherit;
  font-family: var(--font-mono);
  font-size: 0.75rem;
  cursor: pointer;
}

.toggles button:hover {
  background: var(--hover);
}

.toggles button.on {
  border-color: var(--glass-border);
  background: var(--hover-strong);
  color: var(--gray-light);
}

.note,
.err {
  margin: 0.45rem 0.2rem 0;
  font-size: 0.78rem;
}

.err {
  color: var(--error-text);
}

.results {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 0.2rem 0.4rem 0.6rem;
  overflow: auto;
  list-style: none;
}

.results ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.file,
.match {
  display: flex;
  align-items: center;
  gap: 0.35rem;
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
.match:hover {
  background: var(--hover);
}

.file {
  height: 1.75rem;
  padding: 0 0.4rem;
  font-size: 0.86rem;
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
  flex: 0 0 auto;
  font-weight: 550;
}

.dir {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 0.75rem;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.count {
  flex: 0 0 auto;
  padding: 0 6px;
  border-radius: var(--radius-pill);
  background: var(--hover);
  font-size: 0.7rem;
}

.match {
  height: 1.55rem;
  padding: 0 0.4rem 0 1.9rem;
  font-size: 0.8rem;
}

.ln {
  flex: 0 0 2.2rem;
  font-size: 0.72rem;
  text-align: right;
}

.text {
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: 0.78rem;
  white-space: pre;
  text-overflow: ellipsis;
}

mark {
  border-radius: 3px;
  background: rgba(230, 211, 163, 0.25);
  color: #f5ead0;
}
</style>
