<script setup lang="ts">
import { computed } from "vue";
import { useUi, type SidebarView } from "../stores/ui";
import { useGit } from "../stores/git";
import { useWorkspace } from "../stores/workspace";
import { keysFor } from "../editor/keybindings";
import { t } from "../i18n";
import FileTree from "./FileTree.vue";
import SearchPanel from "./SearchPanel.vue";
import GitPanel from "./GitPanel.vue";
import ExtensionsPanel from "./ExtensionsPanel.vue";

const ui = useUi();
const git = useGit();
const ws = useWorkspace();

const withKeys = (label: string, id: string) => {
  const k = keysFor(id)[0];
  return k ? `${t(label)} (${k})` : t(label);
};
const settingsOpen = computed(() => ws.activeTab?.kind === "settings");

const changes = computed(() => (git.status?.files.length ?? 0) || null);

const views: { id: SidebarView; label: string; command: string; icon: string }[] = [
  {
    id: "files",
    label: "Файли",
    command: "view.files",
    icon: "M3.5 2.5h5l3 3v8h-8zM8.5 2.5v3h3M5.5 8.5h4M5.5 11h4",
  },
  {
    id: "search",
    label: "Пошук",
    command: "view.search",
    icon: "M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.3 10.3l3.2 3.2",
  },
  {
    id: "git",
    label: "Git",
    command: "view.git",
    icon: "M5 3v7m0 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm6-5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 0c0 3-6 2-6 5",
  },
  {
    id: "extensions",
    label: "Розширення",
    command: "view.extensions",
    icon: "M6 2.5h4v2a1.25 1.25 0 1 0 2.5 0v-2H14V7h-2a1.25 1.25 0 1 0 0 2.5h2V14H9.5v-2a1.25 1.25 0 1 0-2.5 0v2H2.5V9.5h2a1.25 1.25 0 1 0 0-2.5h-2V2.5z",
  },
];

const index = computed(() => views.findIndex((v) => v.id === ui.sidebarView));
const current = computed(() => views[index.value]);
</script>

<template>
  <aside class="sidebar floating">
    <div class="switch segmented" role="tablist">
      <span class="segmented-thumb thumb" :style="{ transform: `translateX(${index * 100}%)` }" />
      <button
        v-for="v in views"
        :key="v.id"
        class="segmented-btn"
        role="tab"
        :aria-selected="ui.sidebarView === v.id"
        :title="withKeys(v.label, v.command)"
        @click="ui.showView(v.id)"
      >
        <svg viewBox="0 0 16 16"><path :d="v.icon" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" /></svg>
        <span v-if="v.id === 'git' && changes" class="badge num">{{ changes > 99 ? "99+" : changes }}</span>
      </button>
    </div>
    <div class="view-title">{{ t(current.label) }}</div>

    <FileTree v-show="ui.sidebarView === 'files'" />
    <SearchPanel v-show="ui.sidebarView === 'search'" />
    <GitPanel v-show="ui.sidebarView === 'git'" />
    <ExtensionsPanel v-if="ui.sidebarView === 'extensions'" />

    <!-- нижній ряд кнопок: налаштування, термінал, палітра команд -->
    <footer class="bar">
      <button class="bar-btn" :class="{ on: settingsOpen }" :title="withKeys('Налаштування', 'app.settings')" @click="ws.openSettings()">
        <svg viewBox="0 0 16 16"><path d="M6.7 1.8h2.6l.4 1.7 1.3.7 1.6-.6 1.3 2.2-1.3 1.2v1.4l1.3 1.2-1.3 2.2-1.6-.6-1.3.7-.4 1.7H6.7l-.4-1.7-1.3-.7-1.6.6-1.3-2.2 1.3-1.2V7l-1.3-1.2L3.4 3.6l1.6.6 1.3-.7Z M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" /></svg>
        <span class="bar-label">{{ t("Налаштування") }}</span>
      </button>
      <span class="grow" />
      <button class="bar-btn icon" :title="withKeys('Палітра команд', 'palette.commands')" @click="ui.palette = 'commands'">
        <svg viewBox="0 0 16 16"><path d="M2.5 3.5h11v9h-11zM5 6.5l2 1.5-2 1.5M8.5 10h2.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <button class="bar-btn icon" :title="withKeys('Тема', 'theme.pick')" @click="ui.palette = 'themes'">
        <svg viewBox="0 0 16 16"><path d="M8 14A6 6 0 1 1 8 2c3.3 0 6 2.2 6 5 0 1.7-1.3 3-3 3H9.5a1.5 1.5 0 0 0-1 2.6c.6.6.2 1.4-.5 1.4ZM4.5 8.5h.01M6 5.5h.01M10 5.5h.01" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <button class="bar-btn icon" :class="{ on: ui.panelOpen && ui.panelView === 'terminal' }" :title="withKeys('Термінал', 'view.terminal')" @click="ui.togglePanel('terminal')">
        <svg viewBox="0 0 16 16"><path d="M3 4.5l3.5 3.5L3 11.5M8 12h5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
    </footer>
  </aside>
</template>

<style scoped>
.sidebar {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.switch {
  display: flex;
  margin: 0.6rem 0.6rem 0;
}

/* повзунок шириною в одну кнопку; ширину кнопок вирівнює flex */
.thumb {
  width: calc((100% - 8px) / 4);
}

.switch .segmented-btn {
  position: relative;
  display: grid;
  flex: 1;
  place-items: center;
  min-width: 0;
  height: 2rem;
  padding: 0;
}

.segmented-btn svg {
  width: 17px;
  height: 17px;
}

.badge {
  position: absolute;
  top: 1px;
  right: 6px;
  min-width: 14px;
  padding: 0 3px;
  border-radius: var(--radius-pill);
  background: var(--gray-light);
  color: var(--color-bg-deep);
  font-size: 0.6rem;
  font-weight: 700;
  line-height: 14px;
}

.bar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 2px;
  margin-top: auto;
  padding: 6px;
  border-top: 1px solid var(--glass-border);
}

.grow {
  flex: 1;
}

.bar-btn {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  height: 2rem;
  min-width: 0;
  padding: 0 0.6rem;
  border: none;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--gray);
  font: inherit;
  font-size: 0.82rem;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.bar-btn.icon {
  justify-content: center;
  width: 2rem;
  padding: 0;
}

.bar-btn svg {
  flex: 0 0 16px;
  width: 16px;
  height: 16px;
}

.bar-btn:hover {
  background: var(--hover);
  color: var(--gray-light);
}

.bar-btn.on {
  background: var(--thumb);
  box-shadow: var(--thumb-shadow);
  color: var(--gray-light);
}

.bar-label {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.view-title {
  padding: 0.55rem 1rem 0;
  color: var(--gray);
  font-size: 0.7rem;
  font-weight: 650;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
</style>
