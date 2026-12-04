// Git: статус відкритої теки, дії над файлами, позначки для дерева.
import { defineStore } from "pinia";
import { plural, t } from "../i18n";
import { computed, ref, watch } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { useWorkspace } from "./workspace";

export interface FileStatus {
  path: string;
  index: string;
  worktree: string;
  from?: string;
}

interface GitStatus {
  repo: boolean;
  root: string | null;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: FileStatus[];
}

/** Одна буква для дерева й списків, як у VSCode */
export type Mark = "M" | "A" | "D" | "U" | "R" | "C";

export function markOf(f: FileStatus, staged: boolean): Mark {
  const c = staged ? f.index : f.worktree;
  if (f.index === "U" || f.worktree === "U" || (f.index === "A" && f.worktree === "A") || (f.index === "D" && f.worktree === "D")) return "C";
  if (c === "?") return "U";
  if (c === "A") return "A";
  if (c === "D") return "D";
  if (c === "R") return "R";
  return "M";
}

export const useGit = defineStore("git", () => {
  const ws = useWorkspace();
  const status = ref<GitStatus | null>(null);
  const busy = ref<string | null>(null);
  const error = ref<string | null>(null);
  const message = ref("");

  const staged = computed(() => status.value?.files.filter((f) => f.index !== " " && f.index !== "?") ?? []);
  const changes = computed(() => status.value?.files.filter((f) => f.worktree !== " ") ?? []);
  const repoRoot = computed(() => status.value?.root ?? null);

  /** абсолютний шлях → позначка; папки з чимось зміненим всередині → true */
  const decorations = computed(() => {
    const files = new Map<string, Mark>();
    const dirs = new Set<string>();
    const root = repoRoot.value;
    if (!root) return { files, dirs };
    for (const f of status.value!.files) {
      const abs = `${root}/${f.path.replace(/\/$/, "")}`;
      files.set(abs, f.worktree !== " " ? markOf(f, false) : markOf(f, true));
      for (let i = abs.lastIndexOf("/"); i > root.length; i = abs.lastIndexOf("/", i - 1)) dirs.add(abs.slice(0, i));
    }
    return { files, dirs };
  });

  let seq = 0;
  async function refresh() {
    const root = ws.root;
    if (!root) {
      status.value = null;
      return;
    }
    const id = ++seq;
    try {
      const s = await invoke<GitStatus>("git_status", { root });
      if (id === seq) status.value = s;
    } catch (e) {
      if (id === seq) error.value = String(e);
    }
  }

  async function run(action: string, paths: string[] = [], msg?: string) {
    if (!repoRoot.value && action !== "init") return;
    busy.value = action;
    error.value = null;
    try {
      await invoke<string>("git_run", { root: repoRoot.value ?? ws.root, action, paths, message: msg ?? null });
      if (action === "commit") message.value = "";
    } catch (e) {
      error.value = String(e);
    } finally {
      busy.value = null;
      await refresh();
    }
  }

  async function discard(files: FileStatus[]) {
    if (!files.length) return;
    const names = files.length === 1 ? `«${files[0].path}»` : `${files.length} ${plural(files.length, ["файлі", "файлах", "файлах"], ["file", "files"])}`;
    const ok = await ask(t("Відкинути зміни в {names}? Це не можна скасувати.", { names }), {
      title: "Warm Smoke Tornos",
      kind: "warning",
      okLabel: t("Відкинути"),
      cancelLabel: t("Скасувати"),
    });
    if (!ok) return;
    const untracked = files.filter((f) => f.worktree === "?").map((f) => f.path);
    const tracked = files.filter((f) => f.worktree !== "?").map((f) => f.path);
    try {
      if (untracked.length) await invoke("git_delete_untracked", { root: repoRoot.value, paths: untracked });
      if (tracked.length) await run("discard", tracked);
      else await refresh();
      ws.treeVersion++;
      ws.reloadFromDisk(files.map((f) => `${repoRoot.value}/${f.path}`));
    } catch (e) {
      error.value = String(e);
    }
  }

  // оновлюємо: при зміні теки, після збереження, коли вікно отримує фокус і раз на кілька секунд
  watch(() => ws.root, refresh, { immediate: true });
  watch(() => ws.saveCount, refresh);
  watch(() => ws.treeVersion, refresh);
  window.addEventListener("focus", refresh);
  setInterval(() => {
    if (document.visibilityState === "visible" && document.hasFocus()) refresh();
  }, 4000);

  return {
    status,
    staged,
    changes,
    repoRoot,
    decorations,
    busy,
    error,
    message,
    refresh,
    stage: (paths: string[]) => run("stage", paths),
    unstage: (paths: string[]) => run("unstage", paths),
    commit: () => run("commit", [], message.value),
    pull: () => run("pull"),
    push: () => run("push"),
    init: () => run("init"),
    discard,
  };
});
