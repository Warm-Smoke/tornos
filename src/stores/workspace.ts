// Стан IDE: відкрита папка, вкладки, активний файл.
import { defineStore } from "pinia";
import { computed, markRaw, reactive, ref, watch } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { monaco } from "../editor/monaco";
import { editorRef } from "../editor/instance";
import { notifySaved } from "../editor/lsp";
import { settings } from "../settings";
import { t } from "../i18n";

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

/** Різниця з git: path = "diff:<staged|work>:<абсолютний шлях>" */
export interface DiffTab {
  kind: "diff";
  path: string;
  name: string;
  dirty: false;
  file: string;
  /** шлях відносно кореня репозиторію — для `git show` */
  rel: string;
  repo: string;
  staged: boolean;
}

/** Налаштування IDE у вкладці. path = "tornos:settings" */
export interface SettingsTab {
  kind: "settings";
  path: string;
  name: string;
  dirty: false;
}

export type SettingsSection = "general" | "appearance" | "editor" | "terminal" | "keys" | "about";

export type Tab = FileTab | ExtensionTab | DiffTab | SettingsTab;

/** Куди поставити курсор після відкриття файлу (з пошуку, з палітри) */
export interface RevealAt {
  path: string;
  line: number;
  col: number;
  len?: number;
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export const useWorkspace = defineStore("workspace", () => {
  const root = ref<string | null>(null);
  const tabs = ref<Tab[]>([]);
  const activePath = ref<string | null>(null);
  const error = ref<string | null>(null);

  /** Виділений рядок у дереві: куди класти нові файли */
  const selected = ref<Entry | null>(null);
  /** Поле «нова назва» в дереві: у якій папці і що створюємо */
  const creating = ref<{ dir: string; isDir: boolean } | null>(null);
  /** Лічильник змін для кожної папки: дерево перечитує папку, коли він росте */
  const dirVersion = reactive<Record<string, number>>({});
  /** «Оновити все»: кожна розгорнута папка перечитує себе */
  const treeVersion = ref(0);
  /** EditorPane забирає це, коли файл стане активним */
  const pendingReveal = ref<RevealAt | null>(null);
  /** росте після кожного збереження: git оновлює статус */
  const saveCount = ref(0);
  /** який розділ показати, коли відкриваємо налаштування */
  const settingsSection = ref<SettingsSection>("general");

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

  function refreshDir(dir: string) {
    dirVersion[dir] = (dirVersion[dir] ?? 0) + 1;
  }

  const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));

  /** Почати створення: у вказаній папці, у виділеній, або в корені. */
  function startCreate(isDir: boolean, dir?: string) {
    if (!root.value) return;
    const target = dir ?? (selected.value ? (selected.value.isDir ? selected.value.path : parentOf(selected.value.path)) : root.value);
    creating.value = { dir: target, isDir };
  }

  async function finishCreate(name: string) {
    const c = creating.value;
    creating.value = null;
    if (!c || !name.trim()) return;
    try {
      const path = await invoke<string>("create_entry", { dir: c.dir, name, isDir: c.isDir });
      // "a/b/c.ts" міг створити кілька папок: перечитуємо папку, де почали
      refreshDir(c.dir);
      if (!c.isDir) await openFile(path);
      error.value = null;
    } catch (e) {
      fail(e);
    }
  }

  async function openFile(path: string, at?: Omit<RevealAt, "path">) {
    if (at) pendingReveal.value = { path, ...at };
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
      let autoSaveTimer: number | undefined;
      model.onDidChangeContent(() => {
        const tab = tabs.value.find((x): x is FileTab => x.kind === "file" && x.path === path);
        if (!tab) return;
        tab.dirty = model.getAlternativeVersionId() !== tab.savedVersion;
        // автозбереження «через секунду після останньої зміни»
        if (tab.dirty && settings.editor.autoSave === "afterDelay") {
          clearTimeout(autoSaveTimer);
          autoSaveTimer = window.setTimeout(() => tab.dirty && save(tab, { auto: true }), 1000);
        }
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

  function openDiff(file: string, repo: string, rel: string, staged: boolean) {
    const path = `diff:${staged ? "staged" : "work"}:${file}`;
    if (!tabs.value.some((t) => t.path === path)) {
      tabs.value.push({
        kind: "diff",
        path,
        name: `${baseName(file)} ${staged ? t("(індекс)") : t("(зміни)")}`,
        dirty: false,
        file,
        rel,
        repo,
        staged,
      });
    }
    activePath.value = path;
  }

  /** Файли змінились на диску (git відкинув зміни…): перечитати незмінені вкладки. */
  async function reloadFromDisk(paths: string[]) {
    for (const t of tabs.value) {
      if (t.kind !== "file" || t.dirty || !paths.includes(t.path)) continue;
      try {
        const text = await invoke<string>("read_file", { path: t.path });
        if (text !== t.model.getValue()) {
          t.model.setValue(text);
          t.savedVersion = t.model.getAlternativeVersionId();
          t.dirty = false;
        }
      } catch {
        // файл видалили — вкладка лишається з тим, що було
      }
    }
  }

  function openSettings(section?: SettingsSection) {
    if (section) settingsSection.value = section;
    const path = "tornos:settings";
    if (!tabs.value.some((x) => x.path === path)) {
      tabs.value.push({ kind: "settings", path, name: "settings", dirty: false });
    }
    activePath.value = path;
  }

  async function save(tab = activeTab.value, opts: { auto?: boolean } = {}) {
    if (tab?.kind !== "file") return;
    try {
      // форматування перед збереженням — лише вручну і лише для файлу, відкритого в редакторі
      const ed = editorRef.value;
      if (!opts.auto && settings.editor.formatOnSave && ed?.getModel() === tab.model) {
        await ed.getAction("editor.action.formatDocument")?.run();
      }
      await invoke("write_file", { path: tab.path, contents: tab.model.getValue() });
      tab.savedVersion = tab.model.getAlternativeVersionId();
      tab.dirty = false;
      notifySaved(tab.model);
      saveCount.value++;
      error.value = null;
    } catch (e) {
      fail(e);
    }
  }

  async function saveAll() {
    for (const tab of tabs.value) if (tab.kind === "file" && tab.dirty) await save(tab, { auto: true });
  }

  // автозбереження «при зміні фокусу»: перемкнули вкладку або вийшли з вікна
  watch(activePath, (_now, before) => {
    if (settings.editor.autoSave !== "onFocusChange") return;
    const prev = tabs.value.find((x) => x.path === before);
    if (prev?.kind === "file" && prev.dirty) save(prev, { auto: true });
  });
  window.addEventListener("blur", () => {
    if (settings.editor.autoSave === "onFocusChange") saveAll();
  });

  async function closeTab(path: string) {
    const i = tabs.value.findIndex((t) => t.path === path);
    if (i < 0) return;
    const tab = tabs.value[i];
    if (tab.dirty) {
      const drop = await ask(t("«{name}» має незбережені зміни. Закрити без збереження?", { name: tab.name }), {
        title: "Warm Smoke Tornos",
        kind: "warning",
        okLabel: t("Закрити"),
        cancelLabel: t("Скасувати"),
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
    selected,
    creating,
    dirVersion,
    treeVersion,
    pendingReveal,
    refreshDir,
    startCreate,
    finishCreate,
    tabs,
    activePath,
    activeTab,
    error,
    openFolder,
    listDir,
    openFile,
    openExtension,
    openDiff,
    reloadFromDisk,
    saveCount,
    save,
    saveAll,
    openSettings,
    settingsSection,
    closeTab,
  };
});
