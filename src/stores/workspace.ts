// Стан IDE: відкрита папка, вкладки, активний файл.
import { defineStore } from "pinia";
import { computed, markRaw, ref } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { monaco } from "../editor/monaco";

export interface Entry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface FileTab {
  kind: "file";
  path: string;
  name: string;
  dirty: boolean;
  /** версія моделі на момент останнього збереження */
  savedVersion: number;
  model: monaco.editor.ITextModel;
}

/** Сторінка розширення у вкладці, як у VSCode. path = "ext:<id>" */
export interface ExtensionTab {
  kind: "extension";
  path: string;
  name: string;
  dirty: false;
  id: string;
}

export type Tab = FileTab | ExtensionTab;

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export const useWorkspace = defineStore("workspace", () => {
  const root = ref<string | null>(null);
  const tabs = ref<Tab[]>([]);
  const activePath = ref<string | null>(null);
  const error = ref<string | null>(null);

  const rootName = computed(() => (root.value ? baseName(root.value) : null));
  const activeTab = computed(() => tabs.value.find((t) => t.path === activePath.value) ?? null);

  function fail(e: unknown) {
    error.value = String(e);
  }

  async function openFolder() {
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked !== "string") return;
    // старі вкладки лишаються: їх можна закрити вручну
    root.value = picked;
  }

  function listDir(path: string) {
    return invoke<Entry[]>("read_dir", { path });
  }

  async function openFile(path: string) {
    if (tabs.value.some((t) => t.path === path)) {
      activePath.value = path;
      return;
    }
    try {
      const text = await invoke<string>("read_file", { path });
      const uri = monaco.Uri.file(path);
      // мову Monaco визначає сам за розширенням у uri
      const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(text, undefined, uri);
      const tab: FileTab = {
        kind: "file",
        path,
        name: baseName(path),
        dirty: false,
        savedVersion: model.getAlternativeVersionId(),
        model: markRaw(model),
      };
      tabs.value.push(tab);
      model.onDidChangeContent(() => {
        const t = tabs.value.find((x): x is FileTab => x.kind === "file" && x.path === path);
        if (t) t.dirty = model.getAlternativeVersionId() !== t.savedVersion;
      });
      activePath.value = path;
      error.value = null;
    } catch (e) {
      fail(e);
    }
  }

  function openExtension(id: string, name: string) {
    const path = `ext:${id}`;
    if (!tabs.value.some((t) => t.path === path)) {
      tabs.value.push({ kind: "extension", path, name, dirty: false, id });
    }
    activePath.value = path;
  }

  async function save(tab = activeTab.value) {
    if (tab?.kind !== "file") return;
    try {
      await invoke("write_file", { path: tab.path, contents: tab.model.getValue() });
      tab.savedVersion = tab.model.getAlternativeVersionId();
      tab.dirty = false;
      error.value = null;
    } catch (e) {
      fail(e);
    }
  }

  async function closeTab(path: string) {
    const i = tabs.value.findIndex((t) => t.path === path);
    if (i < 0) return;
    const tab = tabs.value[i];
    if (tab.dirty) {
      const drop = await ask(`«${tab.name}» має незбережені зміни. Закрити без збереження?`, {
        title: "Warm Smoke Tornos",
        kind: "warning",
      });
      if (!drop) return;
    }
    tabs.value.splice(i, 1);
    if (tab.kind === "file") tab.model.dispose();
    if (activePath.value === path) {
      const next = tabs.value[i] ?? tabs.value[i - 1];
      activePath.value = next?.path ?? null;
    }
  }

  return {
    root,
    rootName,
    tabs,
    activePath,
    activeTab,
    error,
    openFolder,
    listDir,
    openFile,
    openExtension,
    save,
    closeTab,
  };
});
