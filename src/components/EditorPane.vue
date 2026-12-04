<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { monaco } from "../editor/monaco";
import { useWorkspace } from "../stores/workspace";
import ExtensionPage from "./extensions/ExtensionPage.vue";

const ws = useWorkspace();
const host = ref<HTMLElement>();
const editor = shallowRef<monaco.editor.IStandaloneCodeEditor>();

// позиція курсора для кожного файлу, щоб повертатися туди ж при перемиканні вкладок
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState | null>();
const cursor = ref({ line: 1, col: 1 });

onMounted(() => {
  const ed = monaco.editor.create(host.value!, {
    model: null,
    theme: "warm-smoke",
    // кольори дає tree-sitter через семантичні токени (src/editor/syntax.ts)
    "semanticHighlighting.enabled": true,
    automaticLayout: true,
    // Monaco міряє шрифт сам, CSS-змінну він не розуміє: беремо значення токена --font-mono
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim(),
    fontSize: 14,
    lineHeight: 22,
    fontLigatures: true,
    minimap: { enabled: false },
    padding: { top: 12, bottom: 12 },
    smoothScrolling: true,
    cursorSmoothCaretAnimation: "on",
    cursorBlinking: "smooth",
    renderLineHighlight: "all",
    scrollBeyondLastLine: false,
    stickyScroll: { enabled: true },
    bracketPairColorization: { enabled: true },
    scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
  });

  ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => ws.save());
  ed.onDidChangeCursorPosition((e) => {
    cursor.value = { line: e.position.lineNumber, col: e.position.column };
  });
  editor.value = ed;
  show(ws.activePath, null);
});

function show(path: string | null, prev: string | null) {
  const ed = editor.value;
  if (!ed) return;
  if (prev && ws.tabs.some((t) => t.path === prev)) viewStates.set(prev, ed.saveViewState());
  else if (prev) viewStates.delete(prev);

  const tab = ws.tabs.find((t) => t.path === path);
  ed.setModel(tab?.kind === "file" ? tab.model : null);
  if (tab?.kind === "file") {
    const state = viewStates.get(tab.path);
    if (state) ed.restoreViewState(state);
    ed.focus();
  }
}

watch(() => ws.activePath, show);

onBeforeUnmount(() => editor.value?.dispose());
</script>

<template>
  <div class="pane">
    <div ref="host" class="host" :class="{ hidden: !ws.activeTab, gone: ws.activeTab?.kind === 'extension' }" />
    <ExtensionPage v-if="ws.activeTab?.kind === 'extension'" :key="ws.activeTab.id" :id="ws.activeTab.id" />
    <div v-if="!ws.activeTab" class="placeholder">
      <h2>Warm Smoke Tornos</h2>
      <p class="muted">Відкрий файл у дереві зліва</p>
      <p class="keys muted">
        <span><kbd>Ctrl</kbd> <kbd>O</kbd> відкрити папку</span>
        <span><kbd>Ctrl</kbd> <kbd>S</kbd> зберегти</span>
      </p>
    </div>
    <footer class="status">
      <span v-if="ws.error" class="err" :title="ws.error" @click="ws.error = null">{{ ws.error }}</span>
      <span v-else-if="ws.activeTab?.kind === 'extension'" class="muted">Розширення Zed · {{ ws.activeTab.id }}</span>
      <span v-else class="muted path">{{ ws.activeTab?.path ?? "" }}</span>
      <span v-if="ws.activeTab?.kind === 'file'" class="muted num">
        {{ ws.activeTab.model.getLanguageId() }} · {{ cursor.line }}:{{ cursor.col }}
      </span>
    </footer>
  </div>
</template>

<style scoped>
.pane {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.host {
  flex: 1;
  min-height: 0;
}

.host.hidden {
  visibility: hidden;
}

.host.gone {
  display: none;
}

.placeholder {
  position: absolute;
  inset: 0 0 2rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  pointer-events: none;
}

.placeholder p {
  margin: 0;
}

.keys {
  display: flex;
  gap: 1.5rem;
  margin-top: 1rem !important;
  font-size: 0.85rem;
}

kbd {
  padding: 0.1rem 0.4rem;
  border: 1px solid var(--glass-border);
  border-radius: 6px;
  background: var(--glass);
  font-family: var(--font);
}

.status {
  display: flex;
  flex: 0 0 2rem;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0 1rem;
  border-top: 1px solid var(--glass-border);
  font-size: 0.8rem;
}

.status > span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.err {
  color: #ff8a7a;
  cursor: pointer;
}
</style>
