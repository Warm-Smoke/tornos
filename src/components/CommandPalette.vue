<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { useUi, type PaletteMode } from "../stores/ui";
import { useWorkspace } from "../stores/workspace";
import { commandLabel, useCommands } from "../editor/commands";
import { keysFor } from "../editor/keybindings";
import { t as tr } from "../i18n";
import { fuzzy, highlightParts } from "../editor/fuzzy";
import { fileIcon } from "../editor/icons";
import { editorRef } from "../editor/instance";
import { useThemes } from "../stores/themes";

// One window for everything, like VS Code: no prefix — files, ">" — commands, ":" — line.
const ui = useUi();
const ws = useWorkspace();
const themes = useThemes();
const commands = useCommands();

const PREFIX: Record<PaletteMode, string> = { files: "", commands: ">", line: ":", themes: "" };

const input = ref<HTMLInputElement>();
const text = ref(PREFIX[ui.palette ?? "files"]);
const selected = ref(0);
const files = ref<string[]>([]);
const listEl = ref<HTMLElement>();

const mode = computed<PaletteMode>(() => {
  if (ui.palette === "themes") return "themes";
  if (text.value.startsWith(">")) return "commands";
  if (text.value.startsWith(":")) return "line";
  return "files";
});
const query = computed(() => (mode.value === "files" || mode.value === "themes" ? text.value : text.value.slice(1)).trim());

interface Item {
  key: string;
  label: string;
  detail?: string;
  icon?: string;
  hint?: string;
  parts?: { text: string; hit: boolean }[];
  run: () => void;
}

const MAX = 60;

const items = computed<Item[]>(() => {
  if (mode.value === "line") {
    const model = editorRef.value?.getModel();
    const n = parseInt(query.value, 10);
    if (!model) return [{ key: "none", label: tr("Немає відкритого файлу"), run: () => {} }];
    const total = model.getLineCount();
    const line = Math.min(Math.max(1, n || 1), total);
    return [
      {
        key: "line",
        label: n ? tr("Перейти до рядка {n}", { n: line }) : tr("Введи номер рядка (1–{total})", { total }),
        run: () => {
          if (!n || !ws.activeTab || ws.activeTab.kind !== "file") return;
          ws.openFile(ws.activeTab.path, { line, col: 1 });
        },
      },
    ];
  }

  if (mode.value === "commands") {
    return commands
      .map((c) => ({ c, label: commandLabel(c), hit: fuzzy(query.value, commandLabel(c)) }))
      .filter((x) => x.hit)
      .sort((a, b) => b.hit!.score - a.hit!.score)
      .map(({ c, label, hit }) => ({
        key: c.id,
        label,
        hint: keysFor(c.id)[0] ?? c.native,
        parts: highlightParts(label, hit!.indices),
        run: c.run,
      }));
  }

  if (mode.value === "themes") {
    return themes.all
      .map((t) => ({ t, hit: fuzzy(query.value, t.name) }))
      .filter((x) => x.hit)
      .sort((a, b) => b.hit!.score - a.hit!.score)
      .map(({ t, hit }) => ({
        key: t.id,
        label: t.name,
        detail: t.source === "built-in" ? tr("вбудована") : t.source,
        hint: t.id === themes.currentId ? tr("поточна") : undefined,
        parts: highlightParts(t.name, hit!.indices),
        run: () => themes.apply(t.id),
      }));
  }

  // files: with no query — open tabs first, then everything else
  const root = ws.root;
  if (!root) return [{ key: "none", label: tr("Спершу відкрий папку"), run: () => ws.openFolder() }];
  const open = new Set(ws.tabs.filter((t) => t.kind === "file").map((t) => t.path.slice(root.length + 1)));
  const scored = files.value
    .map((rel) => ({ rel, hit: fuzzy(query.value, rel) }))
    .filter((x) => x.hit)
    .sort((a, b) => (query.value ? b.hit!.score - a.hit!.score : Number(open.has(b.rel)) - Number(open.has(a.rel))))
    .slice(0, MAX);
  return scored.map(({ rel, hit }) => {
    const slash = rel.lastIndexOf("/");
    const name = rel.slice(slash + 1);
    return {
      key: rel,
      label: name,
      detail: slash > 0 ? rel.slice(0, slash) : "",
      icon: fileIcon(name),
      hint: open.has(rel) ? tr("відкритий") : undefined,
      parts: highlightParts(name, hit!.indices, slash + 1),
      run: () => ws.openFile(`${root}/${rel}`),
    };
  });
});

watch(text, () => (selected.value = 0));
watch(selected, async () => {
  await nextTick();
  listEl.value?.querySelector(".item.sel")?.scrollIntoView({ block: "nearest" });
});

// in theme mode, preview the theme as soon as it's selected with the arrows, like VS Code
const themeBefore = themes.currentId;
watch(
  () => (mode.value === "themes" ? items.value[selected.value]?.key : null),
  (id) => id && themes.preview(id),
);

function close(applied = false) {
  if (mode.value === "themes" && !applied) themes.preview(null);
  ui.palette = null;
  editorRef.value?.focus();
}

function run(item: Item | undefined) {
  if (!item) return;
  close(true);
  item.run();
}

function onKey(e: KeyboardEvent) {
  const n = items.value.length;
  if (e.key === "ArrowDown") selected.value = (selected.value + 1) % Math.max(n, 1);
  else if (e.key === "ArrowUp") selected.value = (selected.value - 1 + n) % Math.max(n, 1);
  else if (e.key === "Enter") run(items.value[selected.value]);
  else if (e.key === "Escape") close();
  else return;
  e.preventDefault();
}

onMounted(async () => {
  input.value?.focus();
  if (ws.root) {
    try {
      files.value = await invoke<string[]>("list_files_cmd", { root: ws.root });
    } catch (e) {
      ws.error = String(e);
    }
  }
  if (mode.value === "themes") selected.value = Math.max(0, items.value.findIndex((i) => i.key === themeBefore));
});

const placeholder = computed(
  () =>
    ({
      files: tr("Назва файлу · «>» команди · «:» рядок"),
      commands: tr("Команда"),
      line: tr("Номер рядка"),
      themes: tr("Тема"),
    })[mode.value],
);
</script>

<template>
  <Teleport to="body">
    <div class="backdrop" @mousedown.self="close()">
      <div class="palette floating" role="dialog">
        <input
          ref="input"
          v-model="text"
          class="input"
          :placeholder="placeholder"
          spellcheck="false"
          @keydown="onKey"
        />
        <ul ref="listEl" class="list">
          <li
            v-for="(item, i) in items"
            :key="item.key"
            class="item"
            :class="{ sel: i === selected }"
            @mousemove="selected = i"
            @click="run(item)"
          >
            <img v-if="item.icon" class="icon" :src="item.icon" alt="" />
            <span class="label">
              <template v-if="item.parts">
                <span v-for="(p, k) in item.parts" :key="k" :class="{ hit: p.hit }">{{ p.text }}</span>
              </template>
              <template v-else>{{ item.label }}</template>
            </span>
            <span v-if="item.detail" class="detail muted">{{ item.detail }}</span>
            <span v-if="item.hint" class="hint muted">{{ item.hint }}</span>
          </li>
          <li v-if="!items.length" class="item empty muted">{{ tr("Нічого не знайдено") }}</li>
        </ul>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 900;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 12vh;
  background: rgba(0, 0, 0, 0.25);
  animation: fade 0.12s ease;
}

@keyframes fade {
  from {
    opacity: 0;
  }
}

.palette {
  display: flex;
  flex-direction: column;
  width: min(640px, calc(100vw - 32px));
  max-height: 60vh;
  padding: 8px;
  box-sizing: border-box;
  animation: drop 0.16s var(--ease-out);
}

@keyframes drop {
  from {
    opacity: 0;
    transform: translateY(-8px);
  }
}

.input {
  flex: 0 0 auto;
  width: 100%;
}

.list {
  margin: 6px 0 0;
  padding: 0;
  overflow: auto;
  list-style: none;
}

.item {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  height: 2.1rem;
  padding: 0 0.7rem;
  border-radius: 8px;
  font-size: 0.9rem;
  white-space: nowrap;
  cursor: pointer;
}

.item.sel {
  background: var(--thumb);
  box-shadow: var(--thumb-shadow);
}

.item.empty {
  cursor: default;
}

.icon {
  flex: 0 0 16px;
  width: 16px;
  height: 16px;
  filter: saturate(0.7);
}

.label {
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hit {
  color: var(--match);
  font-weight: 650;
}

.detail {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: 0.8rem;
  text-overflow: ellipsis;
}

.hint {
  flex: 0 0 auto;
  margin-left: auto;
  font-size: 0.75rem;
}
</style>
