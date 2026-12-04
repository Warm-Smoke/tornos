<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useWorkspace, type Entry } from "../stores/workspace";
import { fileIcon, folderIcon } from "../editor/icons";
import { useGit } from "../stores/git";
import { settings } from "../settings";
import NewEntryInput from "./tree/NewEntryInput.vue";

const props = defineProps<{ entry: Entry; depth: number }>();
const emit = defineEmits<{ menu: [e: MouseEvent, entry: Entry] }>();
const ws = useWorkspace();
const git = useGit();

// позначка git: буква для файлу, крапка-колір для папки зі зміненим усередині
const mark = computed(() => git.decorations.files.get(props.entry.path));
const dirty = computed(() => props.entry.isDir && git.decorations.dirs.has(props.entry.path));

const expanded = ref(false);
const children = ref<Entry[] | null>(null);
const visible = computed(() => (settings.files.showHidden ? children.value : children.value?.filter((c) => !c.name.startsWith("."))) ?? []);

// .vscode, .env, .gitignore — притушені, як у VSCode
const hidden = computed(() => props.entry.name.startsWith("."));
const icon = computed(() =>
  props.entry.isDir ? folderIcon(props.entry.name, expanded.value) : fileIcon(props.entry.name),
);
const isActive = computed(() => !props.entry.isDir && ws.activePath === props.entry.path);
const isSelected = computed(() => ws.selected?.path === props.entry.path);
const creatingHere = computed(() => props.entry.isDir && ws.creating?.dir === props.entry.path);

async function load() {
  try {
    children.value = await ws.listDir(props.entry.path);
  } catch (e) {
    ws.error = String(e);
    expanded.value = false;
  }
}

async function toggle() {
  ws.selected = props.entry;
  if (!props.entry.isDir) {
    ws.openFile(props.entry.path);
    return;
  }
  expanded.value = !expanded.value;
  if (expanded.value && children.value === null) await load();
}

// хтось створив файл у цій папці: перечитати (і розгорнути, щоб було видно)
watch(
  () => ws.dirVersion[props.entry.path],
  async () => {
    expanded.value = true;
    await load();
  },
);

// «Оновити» в шапці: перечитати лише розгорнуті папки
watch(
  () => ws.treeVersion,
  () => {
    if (expanded.value) load();
  },
);

// почали створювати файл тут: розгорнути папку, щоб поле з'явилось на місці
watch(creatingHere, async (yes) => {
  if (yes && !expanded.value) {
    expanded.value = true;
    if (children.value === null) await load();
  }
});
</script>

<template>
  <li>
    <button
      class="row"
      :class="{ active: isActive, selected: isSelected && !isActive, hidden }"
      :data-git="mark ?? (dirty ? 'dir' : undefined)"
      :style="{ paddingLeft: `${0.6 + depth * 0.9}rem` }"
      :title="entry.path"
      @click="toggle"
      @contextmenu.prevent="emit('menu', $event, entry)"
    >
      <svg v-if="entry.isDir" class="chevron" :class="{ open: expanded }" viewBox="0 0 16 16">
        <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <span v-else class="chevron" />
      <img class="icon" :src="icon" alt="" draggable="false" />
      <span class="name">{{ entry.name }}</span>
      <span v-if="mark" class="git-mark">{{ mark }}</span>
      <span v-else-if="dirty" class="git-dot" />
    </button>
    <ul v-if="expanded && children">
      <NewEntryInput v-if="creatingHere" :depth="depth + 1" />
      <TreeNode
        v-for="c in visible"
        :key="c.path"
        :entry="c"
        :depth="depth + 1"
        @menu="(e, entry) => emit('menu', e, entry)"
      />
    </ul>
  </li>
</template>

<style scoped>
ul {
  list-style: none;
  margin: 0;
  padding: 0;
}

.row {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  width: 100%;
  height: 1.75rem;
  padding-right: 0.6rem;
  border: none;
  border-radius: 8px;
  background: none;
  color: var(--gray-light);
  font: inherit;
  font-size: 0.88rem;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.row:hover {
  background: var(--hover);
}

.row.selected {
  background: rgba(255, 255, 255, 0.05);
}

.row.active {
  background: var(--thumb);
  box-shadow: var(--thumb-shadow);
}

/* приховані файли: сірий текст і бліда іконка */
.row.hidden {
  color: var(--gray);
}

.row.hidden .icon {
  opacity: 0.55;
}

.chevron {
  flex: 0 0 14px;
  width: 14px;
  height: 14px;
  color: var(--gray);
  transition: transform 0.15s var(--ease);
}

.chevron.open {
  transform: rotate(90deg);
}

/* кольорові іконки трохи приглушені під спокійний стиль кіта */
.icon {
  flex: 0 0 16px;
  width: 16px;
  height: 16px;
  filter: saturate(0.7);
}

/* кольори git, як у VSCode: змінений — жовтий, новий — зелений, видалений — червоний */
.row[data-git="M"],
.row[data-git="R"],
.row[data-git="dir"] {
  color: var(--git-modified);
}

.row[data-git="A"],
.row[data-git="U"] {
  color: var(--git-added);
}

.row[data-git="D"],
.row[data-git="C"] {
  color: var(--git-deleted);
}

.git-mark {
  flex: 0 0 auto;
  margin-left: auto;
  font-family: var(--font-mono);
  font-size: 0.72rem;
  font-weight: 700;
}

.git-dot {
  flex: 0 0 6px;
  width: 6px;
  height: 6px;
  margin-left: auto;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.7;
}

.name {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
</style>
