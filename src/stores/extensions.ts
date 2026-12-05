// Розширення Zed: каталог, встановлені, встановлення й видалення.
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { applySyntaxInfo, type SyntaxInfo } from "../editor/syntax";
import { reloadServers } from "../editor/lsp";
import { useThemes } from "./themes";

export interface ExtensionInfo {
  id: string;
  name: string;
  version: string;
  description: string | null;
  authors: string[];
  repository: string | null;
  provides: string[];
  downloadCount: number | null;
  publishedAt: string | null;
}

/** Що може містити розширення Zed і що з цього Tornos уже вміє. */
export const PROVIDES: Record<string, { label: string; supported: boolean }> = {
  languages: { label: "Мови", supported: true },
  grammars: { label: "Граматики", supported: true },
  themes: { label: "Теми", supported: true },
  "icon-themes": { label: "Іконки", supported: false },
  "language-servers": { label: "LSP", supported: false },
  snippets: { label: "Сніпети", supported: false },
  "debug-adapters": { label: "Дебагер", supported: false },
  "context-servers": { label: "MCP", supported: false },
  "slash-commands": { label: "Слеш-команди", supported: false },
  "agent-servers": { label: "Агенти", supported: false },
};

/** Фільтри над списком: id для реєстру → підпис. */
export const FILTERS = [
  { id: "", label: "Усі" },
  { id: "languages", label: "Мови" },
  { id: "themes", label: "Теми" },
  { id: "language-servers", label: "LSP" },
  { id: "icon-themes", label: "Іконки" },
  { id: "snippets", label: "Сніпети" },
] as const;

export const useExtensions = defineStore("extensions", () => {
  const query = ref("");
  const provides = ref("");
  const catalog = ref<ExtensionInfo[]>([]);
  const installed = ref<ExtensionInfo[]>([]);
  const loading = ref(false);
  /** id розширення, з яким зараз щось робимо */
  const busy = ref<string | null>(null);
  const error = ref<string | null>(null);

  const installedIds = computed(() => new Set(installed.value.map((e) => e.id)));
  const installedMatching = computed(() => {
    const q = query.value.trim().toLowerCase();
    return installed.value.filter(
      (e) =>
        (!provides.value || e.provides.includes(provides.value)) &&
        (!q || e.name.toLowerCase().includes(q) || e.id.includes(q)),
    );
  });

  // відповіді з мережі приходять не по черзі: беремо тільки останню
  let searchSeq = 0;
  async function search() {
    const seq = ++searchSeq;
    loading.value = true;
    error.value = null;
    try {
      const found = await invoke<ExtensionInfo[]>("extension_search", {
        query: query.value,
        provides: provides.value || null,
      });
      if (seq === searchSeq) catalog.value = found;
    } catch (e) {
      if (seq === searchSeq) error.value = String(e);
    } finally {
      if (seq === searchSeq) loading.value = false;
    }
  }

  async function loadInstalled() {
    installed.value = await invoke<ExtensionInfo[]>("extension_installed");
  }

  async function run(id: string, command: "extension_install" | "extension_uninstall") {
    busy.value = id;
    error.value = null;
    try {
      applySyntaxInfo(await invoke<SyntaxInfo>(command, { id }));
      // мовні сервери з розширення з'являються (чи зникають) одразу, без перезапуску
      reloadServers();
      await Promise.all([loadInstalled(), useThemes().load()]);
    } catch (e) {
      error.value = String(e);
    } finally {
      busy.value = null;
    }
  }

  /** Дані про розширення: з каталогу (там є завантаження), інакше з диска. */
  function find(id: string) {
    return catalog.value.find((e) => e.id === id) ?? installed.value.find((e) => e.id === id);
  }

  return {
    query,
    provides,
    catalog,
    installed,
    installedIds,
    installedMatching,
    loading,
    busy,
    error,
    search,
    loadInstalled,
    find,
    install: (id: string) => run(id, "extension_install"),
    uninstall: (id: string) => run(id, "extension_uninstall"),
  };
});

export function readme(repository: string) {
  return invoke<string | null>("extension_readme", { repository });
}

export const formatCount = (n: number | null) =>
  n == null ? "" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
