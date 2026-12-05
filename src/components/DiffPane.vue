<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { monaco } from "../editor/monaco";
import { useWorkspace, type DiffTab } from "../stores/workspace";
import { settings } from "../settings";

// A "before → after" diff, like VS Code:
//   working tree changes: index (or HEAD) → file on disk (the live model if the file is open)
//   index changes:        HEAD → index
const props = defineProps<{ tab: DiffTab }>();
const ws = useWorkspace();

const host = ref<HTMLElement>();
const error = ref<string | null>(null);
let editor: monaco.editor.IStandaloneDiffEditor | null = null;
const owned: monaco.editor.ITextModel[] = [];

function model(text: string, query: string) {
  // our own scheme so it doesn't clash with the open file's model; the path stays — highlighting uses it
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
  // tree-sitter highlighting in both halves of the diff too
  editor.getOriginalEditor().updateOptions({ "semanticHighlighting.enabled": true });
  editor.getModifiedEditor().updateOptions({ "semanticHighlighting.enabled": true });
  try {
    if (props.tab.staged) {
      const [head, index] = await Promise.all([show(false), show(true)]);
      editor.setModel({ original: model(head, "HEAD"), modified: model(index, "index") });
      editor.getModifiedEditor().updateOptions({ readOnly: true });
    } else {
      // the file may be missing from the index (new) — compare with empty then
      const base = (await show(true)) || (await show(false));
      const open = ws.tabs.find((t) => t.kind === "file" && t.path === props.tab.file);
      let modified: monaco.editor.ITextModel;
      if (open && open.kind === "file") {
        modified = open.model; // editing here = editing the open file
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
