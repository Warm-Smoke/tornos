<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { monaco } from "../editor/monaco";
import { useWorkspace } from "../stores/workspace";
import { useUi } from "../stores/ui";
import { MONACO_THEME } from "../stores/themes";
import { editorRef } from "../editor/instance";
import { keysFor } from "../editor/keybindings";
import { settings } from "../settings";
import { t } from "../i18n";
import ExtensionPage from "./extensions/ExtensionPage.vue";
import SettingsPage from "./settings/SettingsPage.vue";
import DiffPane from "./DiffPane.vue";
import { lspState, restartServer } from "../editor/lsp";
import { problemCounts } from "../editor/problems";

const ws = useWorkspace();
const ui = useUi();
const host = ref<HTMLElement>();
const editor = shallowRef<monaco.editor.IStandaloneCodeEditor>();

// cursor position per file, to return to the same place when switching tabs
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState | null>();
const cursor = ref({ line: 1, col: 1 });

const kitMono = () => getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim();

/** Monaco options from settings (Monaco measures the font itself and doesn't understand CSS variables — use the value) */
const editorOptions = computed<monaco.editor.IEditorOptions>(() => {
  const e = settings.editor;
  return {
    fontFamily: e.fontFamily.trim() || kitMono(),
    fontSize: e.fontSize,
    lineHeight: e.lineHeight,
    fontLigatures: e.ligatures,
    minimap: { enabled: e.minimap },
    wordWrap: e.wordWrap ? "on" : "off",
    lineNumbers: e.lineNumbers,
    renderWhitespace: e.renderWhitespace,
    cursorStyle: e.cursorStyle,
    cursorBlinking: e.cursorBlinking,
    smoothScrolling: e.smoothScrolling,
    cursorSmoothCaretAnimation: e.smoothScrolling ? "on" : "off",
    stickyScroll: { enabled: e.stickyScroll },
    bracketPairColorization: { enabled: e.bracketPairs },
  };
});

// tab size belongs to the file (model), not the editor
function applyModelOptions() {
  for (const m of monaco.editor.getModels()) {
    m.updateOptions({ tabSize: settings.editor.tabSize, insertSpaces: settings.editor.insertSpaces });
  }
}

onMounted(() => {
  const ed = monaco.editor.create(host.value!, {
    model: null,
    theme: MONACO_THEME,
    // colors come from tree-sitter through semantic tokens (src/editor/syntax.ts)
    "semanticHighlighting.enabled": true,
    automaticLayout: true,
    padding: { top: 12, bottom: 12 },
    renderLineHighlight: "all",
    scrollBeyondLastLine: false,
    detectIndentation: false,
    scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
    ...editorOptions.value,
  });

  ed.onDidChangeCursorPosition((e) => {
    cursor.value = { line: e.position.lineNumber, col: e.position.column };
  });
  editor.value = ed;
  editorRef.value = ed;
  show(ws.activePath, null);
  applyReveal();
});

watch(editorOptions, (o) => editor.value?.updateOptions(o));
watch(() => [settings.editor.tabSize, settings.editor.insertSpaces], applyModelOptions);
const onNewModel = monaco.editor.onDidCreateModel(() => applyModelOptions());

function show(path: string | null, prev: string | null) {
  const ed = editor.value;
  if (!ed) return;
  if (prev && ws.tabs.some((x) => x.path === prev)) viewStates.set(prev, ed.saveViewState());
  else if (prev) viewStates.delete(prev);

  const tab = ws.tabs.find((x) => x.path === path);
  ed.setModel(tab?.kind === "file" ? tab.model : null);
  if (tab?.kind === "file") {
    const state = viewStates.get(tab.path);
    if (state) ed.restoreViewState(state);
    ed.focus();
  }
}

watch(() => ws.activePath, show);

// jump to a line after opening a file from search or the palette
function applyReveal() {
  const r = ws.pendingReveal;
  const ed = editor.value;
  if (!r || !ed || r.path !== ws.activePath || ed.getModel()?.uri.path !== monaco.Uri.file(r.path).path) return;
  ws.pendingReveal = null;
  const end = r.col + (r.len ?? 0);
  ed.setSelection(new monaco.Selection(r.line, r.col, r.line, end));
  ed.revealRangeInCenterIfOutsideViewport(new monaco.Range(r.line, r.col, r.line, end));
  ed.focus();
}
watch(() => [ws.activePath, ws.pendingReveal], applyReveal, { flush: "post" });

// language server for the current file's language
const language = ref<string | null>(null);
watch(
  () => ws.activeTab,
  (tab) => {
    language.value = tab?.kind === "file" ? tab.model.getLanguageId() : null;
  },
  { immediate: true },
);
// Language servers of the current file (two for .vue: Vue and vtsls).
// When all is well — just a dot, names and state in the tooltip; text only when something is wrong.
const lsp = computed(() => {
  const lang = language.value;
  if (!lang) return null;
  const servers = lspState.servers.filter((s) => s.languages.includes(lang));
  if (!servers.length) return null;

  const states = servers.map((s) => {
    if (!s.path) return { s, cls: "off", text: t("не встановлено"), hint: `${t("Встанови:")} ${s.install}` };
    const st = lspState.status[s.id];
    if (st?.status === "running") return { s, cls: "running", text: "", hint: "●" };
    if (st?.status === "stopped") return { s, cls: "stopped", text: t("зупинено"), hint: st.message ?? "" };
    return { s, cls: "starting", text: st?.message ?? t("запускається…"), hint: st?.message ?? t("запускається…") };
  });
  // show the worst state; a missing server doesn't matter if another one for this language works
  const order = ["stopped", "starting", "running", "off"];
  const worst = states.reduce((a, b) => (order.indexOf(b.cls) < order.indexOf(a.cls) ? b : a));
  const stopped = states.filter((x) => x.cls === "stopped").map((x) => x.s.id);

  return {
    cls: worst.cls,
    text: worst.text,
    stopped,
    title: [
      ...states.map((x) => `${x.s.name}: ${x.cls === "running" ? t("працює") : x.text}${x.hint && x.cls !== "running" && x.hint !== x.text ? `\n  ${x.hint}` : ""}`),
      ...(stopped.length ? [t("Клік — перезапустити")] : []),
    ].join("\n"),
  };
});

// "Vue.js" instead of "vue-js": the first language name from the Monaco registry
const languageName = computed(() => {
  const id = language.value;
  if (!id) return "";
  return monaco.languages.getLanguages().find((l) => l.id === id)?.aliases?.[0] ?? id;
});

// hints on the empty screen — from the current keybindings
const hints = computed(() => [
  { keys: keysFor("go.file")[0], label: t("файл") },
  { keys: keysFor("palette.commands")[0], label: t("команди") },
  { keys: keysFor("view.terminal")[0], label: t("термінал") },
]);

onBeforeUnmount(() => {
  onNewModel.dispose();
  editorRef.value = null;
  editor.value?.dispose();
});
</script>

<template>
  <div class="pane">
    <div ref="host" class="host" :class="{ hidden: !ws.activeTab, gone: ws.activeTab && ws.activeTab.kind !== 'file' }" />
    <DiffPane v-if="ws.activeTab?.kind === 'diff'" :key="ws.activeTab.path" :tab="ws.activeTab" />
    <ExtensionPage v-if="ws.activeTab?.kind === 'extension'" :key="ws.activeTab.id" :id="ws.activeTab.id" />
    <SettingsPage v-if="ws.activeTab?.kind === 'settings'" />
    <div v-if="!ws.activeTab" class="placeholder">
      <h2>Warm Smoke Tornos</h2>
      <p class="muted">{{ t("Відкрий файл у дереві зліва або через Ctrl+P") }}</p>
      <p class="keys muted">
        <span v-for="h in hints" :key="h.label">
          <template v-if="h.keys">
            <kbd v-for="k in h.keys.split(/\+(?!$)/)" :key="k">{{ k }}</kbd>
          </template>
          {{ h.label }}
        </span>
      </p>
    </div>
    <footer class="status">
      <span v-if="ws.error" class="err" :title="ws.error" @click="ws.error = null">{{ ws.error }}</span>
      <span v-else-if="ws.activeTab?.kind === 'extension'" class="muted">{{ t("Розширення Zed") }} · {{ ws.activeTab.id }}</span>
      <span v-else-if="ws.activeTab?.kind === 'settings'" class="muted">{{ t("Налаштування зберігаються одразу") }}</span>
      <span v-else-if="ws.activeTab?.kind === 'diff'" class="muted path">
        {{ ws.activeTab.staged ? t("HEAD → індекс") : t("індекс → робоча тека") }} · {{ ws.activeTab.rel }}
      </span>
      <span v-else class="muted path">{{ ws.activeTab?.path ?? "" }}</span>
      <span class="grow" />
      <button
        v-if="lsp"
        class="lsp"
        :class="lsp.cls"
        :title="lsp.title"
        @click="lsp.stopped.forEach(restartServer)"
      >
        <span class="dot" />
        <span v-if="lsp.text">{{ lsp.text }}</span>
      </button>
      <button
        class="term-btn"
        :class="{ on: ui.panelOpen && ui.panelView === 'problems' }"
        :title="`${t('Проблеми')} (${keysFor('view.problems')[0] ?? ''})`"
        @click="ui.togglePanel('problems')"
      >
        <span class="sev err" />{{ problemCounts.error }}
        <span class="sev warn" />{{ problemCounts.warning }}
      </button>
      <button
        class="term-btn"
        :class="{ on: ui.panelOpen && ui.panelView === 'terminal' }"
        :title="`${t('Термінал')} (${keysFor('view.terminal')[0] ?? ''})`"
        @click="ui.togglePanel('terminal')"
      >
        <svg viewBox="0 0 16 16"><path d="M3 4.5l3.5 3.5L3 11.5M8 12h5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
        {{ t("Термінал") }}
      </button>
      <span v-if="ws.activeTab?.kind === 'file'" class="muted num pos">
        {{ languageName }} · {{ cursor.line }}:{{ cursor.col }}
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
  margin-right: 0.2rem;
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
  gap: 0.8rem;
  padding: 0 0.4rem 0 1rem;
  border-top: 1px solid var(--glass-border);
  font-size: 0.8rem;
}

.status > span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.status > .grow {
  flex: 1;
}

.pos {
  flex: 0 0 auto;
  padding-right: 0.6rem;
}

.lsp {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.35rem;
  padding: 0 0.4rem;
  border: none;
  border-radius: 6px;
  background: none;
  color: var(--gray);
  font: inherit;
  font-size: 0.78rem;
  cursor: default;
}

.lsp .dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.8;
}

.lsp.running {
  color: var(--git-added);
}

.lsp.starting .dot {
  animation: lsp-pulse 1.2s ease-in-out infinite;
}

@keyframes lsp-pulse {
  50% {
    opacity: 0.25;
  }
}

.lsp.off .dot {
  background: none;
  box-shadow: inset 0 0 0 1.5px currentColor;
}

.lsp.stopped {
  color: var(--error-text);
  cursor: pointer;
}

.lsp.stopped:hover {
  background: var(--hover);
}

/* terminal button in the bottom right corner */
.term-btn {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.35rem;
  height: 1.6rem;
  padding: 0 0.6rem;
  border: none;
  border-radius: 8px;
  background: none;
  color: var(--gray);
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.sev {
  width: 7px;
  height: 7px;
  margin-left: 0.15rem;
  border-radius: 50%;
}

.sev.err {
  background: var(--error-text);
}

.sev.warn {
  background: var(--git-modified);
}

.term-btn svg {
  width: 14px;
  height: 14px;
}

.term-btn:hover {
  background: var(--hover);
  color: var(--gray-light);
}

.term-btn.on {
  background: var(--thumb);
  color: var(--gray-light);
}

.err {
  color: var(--error-text);
  cursor: pointer;
}
</style>
