<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { monaco } from "../editor/monaco";
import { useWorkspace, type DiffTab } from "../stores/workspace";
import { settings } from "../settings";

// Різниця «було → стало», як у VSCode:
//   зміни в робочій теці: індекс (або HEAD) → файл на диску (жива модель, якщо файл відкритий)
//   зміни в індексі:      HEAD → індекс
const props = defineProps<{ tab: DiffTab }>();
const ws = useWorkspace();

const host = ref<HTMLElement>();
const error = ref<string | null>(null);
let editor: monaco.editor.IStandaloneDiffEditor | null = null;
const owned: monaco.editor.ITextModel[] = [];

function model(text: string, query: string) {
  // своя схема, щоб не зіткнутися з моделлю відкритого файлу; шлях лишаємо — за ним підсвітка
  const uri = monaco.Uri.from({ scheme: "git", path: props.tab.file, query });
  monaco.editor.getModel(uri)?.dispose();
  const m = monaco.editor.createModel(text, undefined, uri);
  owned.push(m);
  return m;
}

const show = (staged: boolean) => invoke<string>("git_show", { root: props.tab.repo, path: props.tab.rel, staged });

onMounted(async () => {
  editor = monaco.editor.createDiffEditor(host.value!, {
    automaticLayout: true,
    renderSideBySide: true,
    fontFamily: settings.editor.fontFamily.trim() || getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim(),
    fontSize: settings.editor.fontSize,
    lineHeight: settings.editor.lineHeight,
    fontLigatures: settings.editor.ligatures,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    renderOverviewRuler: false,
    originalEditable: false,
  });
  // підсвітка tree-sitter і в обох половинах різниці
  editor.getOriginalEditor().updateOptions({ "semanticHighlighting.enabled": true });
  editor.getModifiedEditor().updateOptions({ "semanticHighlighting.enabled": true });
  try {
    if (props.tab.staged) {
      const [head, index] = await Promise.all([show(false), show(true)]);
      editor.setModel({ original: model(head, "HEAD"), modified: model(index, "index") });
      editor.getModifiedEditor().updateOptions({ readOnly: true });
    } else {
      // в індексі файлу може не бути (новий) — тоді порівнюємо з порожнім
      const base = (await show(true)) || (await show(false));
      const open = ws.tabs.find((t) => t.kind === "file" && t.path === props.tab.file);
      let modified: monaco.editor.ITextModel;
      if (open && open.kind === "file") {
        modified = open.model; // редагування тут = редагування відкритого файлу
      } else {
        const text = await invoke<string>("read_file", { path: props.tab.file }).catch(() => "");
        modified = model(text, "work");
        editor.getModifiedEditor().updateOptions({ readOnly: true });
      }
      editor.setModel({ original: model(base, "index"), modified });
    }
  } catch (e) {
    error.value = String(e);
  }
});

onBeforeUnmount(() => {
  editor?.dispose();
  owned.forEach((m) => m.dispose());
});
</script>

<template>
  <div class="diff">
    <p v-if="error" class="err selectable">{{ error }}</p>
    <div ref="host" class="host" />
  </div>
</template>

<style scoped>
.diff {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.host {
  flex: 1;
  min-height: 0;
}

.err {
  margin: 0.6rem 1rem;
  color: var(--danger);
}
</style>
