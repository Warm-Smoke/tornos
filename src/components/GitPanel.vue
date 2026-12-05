<script setup lang="ts">
import { computed, ref } from "vue";
import { t } from "../i18n";
import { markOf, useGit, type FileStatus } from "../stores/git";
import { useWorkspace } from "../stores/workspace";
import { fileIcon } from "../editor/icons";

const git = useGit();
const ws = useWorkspace();

const showStaged = ref(true);
const showChanges = ref(true);

const s = computed(() => git.status);
const canCommit = computed(() => git.staged.length > 0 && git.message.trim().length > 0 && !git.busy);

const name = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dir = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
const abs = (f: FileStatus) => `${git.repoRoot}/${f.path}`;

function openDiff(f: FileStatus, staged: boolean) {
  if (!git.repoRoot) return;
  // new files have nothing to compare with — just open them
  if (!staged && f.worktree === "?") ws.openFile(abs(f));
  else ws.openDiff(abs(f), git.repoRoot, f.path, staged);
}

function onCommitKey(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && canCommit.value) {
    e.preventDefault();
    git.commit();
  }
}
</script>

<template>
  <div class="git">
    <div v-if="!ws.root" class="empty muted">{{ t("Спершу відкрий папку") }}</div>

    <div v-else-if="s && !s.repo" class="empty">
      <p class="muted">{{ t("Ця тека не в git") }}</p>
      <button class="btn" :disabled="!!git.busy" @click="git.init">{{ t("Створити репозиторій") }}</button>
    </div>

    <template v-else-if="s">
      <header>
        <svg class="branch-icon" viewBox="0 0 16 16"><path d="M5 3v7m0 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm6-5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 0c0 3-6 2-6 5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" /></svg>
        <span class="branch" :title="s.upstream ?? t('без upstream')">{{ s.branch ?? "(detached)" }}</span>
        <span v-if="s.ahead || s.behind" class="sync muted num">↑{{ s.ahead }} ↓{{ s.behind }}</span>
        <span class="grow" />
        <button class="btn ghost icon tiny" title="Pull (--ff-only)" :disabled="!!git.busy || !s.upstream" @click="git.pull">
          <svg viewBox="0 0 16 16"><path d="M8 2.5v9m0 0L4.5 8M8 11.5 11.5 8M3 13.5h10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button class="btn ghost icon tiny" title="Push" :disabled="!!git.busy" @click="git.push">
          <svg viewBox="0 0 16 16"><path d="M8 13.5v-9m0 0L4.5 8M8 4.5 11.5 8M3 2.5h10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button class="btn ghost icon tiny" :title="t('Оновити')" @click="git.refresh">
          <svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
      </header>

      <div class="commit">
        <textarea
          v-model="git.message"
          class="input msg"
          rows="2"
          :placeholder="t('Повідомлення коміту (Ctrl+Enter)')"
          spellcheck="false"
          @keydown="onCommitKey"
        />
        <button class="btn commit-btn" :disabled="!canCommit" @click="git.commit">
          {{ git.busy === "commit" ? t("Комічу…") : git.staged.length ? t("Закомітити {n}", { n: git.staged.length }) : t("Нічого не додано") }}
        </button>
        <p v-if="git.busy && git.busy !== 'commit'" class="muted note">git {{ git.busy }}…</p>
        <p v-if="git.error" class="err selectable">{{ git.error }}</p>
      </div>

      <div class="lists">
        <section v-if="git.staged.length">
          <div class="section">
            <button class="title" @click="showStaged = !showStaged">
              <svg :class="{ open: showStaged }" viewBox="0 0 16 16"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
              {{ t("Додані") }} <span class="muted num">{{ git.staged.length }}</span>
            </button>
            <button class="act" :title="t('Прибрати все з індексу')" @click="git.unstage(git.staged.map((f) => f.path))">−</button>
          </div>
          <ul v-show="showStaged">
            <li v-for="f in git.staged" :key="'s' + f.path" class="row" :title="f.path" @click="openDiff(f, true)">
              <img class="icon" :src="fileIcon(name(f.path))" alt="" />
              <span class="name">{{ name(f.path) }}</span>
              <span class="dir muted">{{ dir(f.path) }}</span>
              <span class="acts">
                <button class="act" :title="t('Відкрити файл')" @click.stop="ws.openFile(abs(f))">↗</button>
                <button class="act" :title="t('Прибрати з індексу')" @click.stop="git.unstage([f.path])">−</button>
              </span>
              <span class="mark" :data-mark="markOf(f, true)">{{ markOf(f, true) }}</span>
            </li>
          </ul>
        </section>

        <section>
          <div class="section">
            <button class="title" @click="showChanges = !showChanges">
              <svg :class="{ open: showChanges }" viewBox="0 0 16 16"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
              {{ t("Зміни") }} <span class="muted num">{{ git.changes.length }}</span>
            </button>
            <template v-if="git.changes.length">
              <button class="act" :title="t('Відкинути все')" @click="git.discard(git.changes)">↺</button>
              <button class="act" :title="t('Додати все')" @click="git.stage(git.changes.map((f) => f.path))">+</button>
            </template>
          </div>
          <ul v-show="showChanges">
            <li v-for="f in git.changes" :key="'w' + f.path" class="row" :title="f.path" @click="openDiff(f, false)">
              <img class="icon" :src="fileIcon(name(f.path))" alt="" />
              <span class="name" :class="{ deleted: f.worktree === 'D' }">{{ name(f.path) }}</span>
              <span class="dir muted">{{ dir(f.path) }}</span>
              <span class="acts">
                <button class="act" :title="t('Відкрити файл')" @click.stop="ws.openFile(abs(f))">↗</button>
                <button class="act" :title="t('Відкинути зміни')" @click.stop="git.discard([f])">↺</button>
                <button class="act" :title="t('Додати в індекс')" @click.stop="git.stage([f.path])">+</button>
              </span>
              <span class="mark" :data-mark="markOf(f, false)">{{ markOf(f, false) }}</span>
            </li>
          </ul>
          <p v-if="!git.changes.length && !git.staged.length" class="muted note">{{ t("Змін немає") }}</p>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.git {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.8rem;
}

.empty p {
  margin: 0;
}

header {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.35rem 0.5rem 0.3rem 0.9rem;
  font-size: 0.86rem;
}

.branch-icon {
  flex: 0 0 15px;
  width: 15px;
  height: 15px;
  color: var(--gray);
}

.branch {
  overflow: hidden;
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.sync {
  font-size: 0.75rem;
}

.grow {
  flex: 1;
}

.btn.tiny {
  width: 1.75rem;
  height: 1.75rem;
}

.btn.tiny svg {
  width: 14px;
  height: 14px;
}

.commit {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  padding: 0.2rem 0.6rem 0.4rem;
}

.msg {
  width: 100%;
  height: auto;
  min-height: 3.6rem;
  padding: 0.5rem 0.7rem;
  resize: vertical;
  font-size: 0.86rem;
  line-height: 1.4;
}

.commit-btn {
  height: 2.1rem;
  font-size: 0.85rem;
}

.note,
.err {
  margin: 0.2rem 0.2rem 0;
  font-size: 0.78rem;
}

.err {
  color: var(--danger);
  white-space: pre-wrap;
  word-break: break-word;
}

.lists {
  flex: 1;
  min-height: 0;
  padding: 0 0.4rem 0.6rem;
  overflow: auto;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.section {
  display: flex;
  align-items: center;
  margin-top: 0.4rem;
}

.section .title {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 0.35rem;
  padding: 0.35rem 0.4rem;
  border: none;
  background: none;
  color: var(--gray-light);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 650;
  letter-spacing: 0.06em;
  text-align: left;
  text-transform: uppercase;
  cursor: pointer;
}

.section svg {
  width: 12px;
  height: 12px;
  transition: transform 0.15s var(--ease);
}

.section svg.open {
  transform: rotate(90deg);
}

.row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  height: 1.75rem;
  padding: 0 0.4rem 0 1.4rem;
  border-radius: 8px;
  font-size: 0.86rem;
  cursor: pointer;
}

.row:hover {
  background: var(--hover);
}

.icon {
  flex: 0 0 15px;
  width: 15px;
  height: 15px;
  filter: saturate(0.7);
}

.name {
  flex: 0 1 auto;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.name.deleted {
  text-decoration: line-through;
}

.dir {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 0.74rem;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.acts {
  display: none;
  gap: 1px;
}

.row:hover .acts {
  display: flex;
}

.act {
  display: grid;
  place-items: center;
  width: 1.4rem;
  height: 1.4rem;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: none;
  color: var(--gray-light);
  font: inherit;
  font-size: 0.95rem;
  cursor: pointer;
}

.act:hover {
  background: var(--hover-strong);
}

.mark {
  flex: 0 0 1rem;
  font-family: var(--font-mono);
  font-size: 0.75rem;
  font-weight: 700;
  text-align: center;
}

.mark[data-mark="M"],
.mark[data-mark="R"] {
  color: var(--git-modified);
}

.mark[data-mark="A"],
.mark[data-mark="U"] {
  color: var(--git-added);
}

.mark[data-mark="D"],
.mark[data-mark="C"] {
  color: var(--git-deleted);
}
</style>
