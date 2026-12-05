<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { locale, t } from "../../i18n";
import { openUrl } from "@tauri-apps/plugin-opener";
import { formatCount, PROVIDES, readme, useExtensions } from "../../stores/extensions";
import { renderReadme } from "../../editor/markdown";
import ExtensionAvatar from "./ExtensionAvatar.vue";
import ProvidesChips from "./ProvidesChips.vue";

const props = defineProps<{ id: string }>();
const store = useExtensions();

const ext = computed(() => store.find(props.id));
const isInstalled = computed(() => store.installedIds.has(props.id));
const busy = computed(() => store.busy === props.id);
const unsupported = computed(() => ext.value?.provides.filter((p) => !PROVIDES[p]?.supported) ?? []);
const authors = computed(() => ext.value?.authors.map((a) => a.replace(/\s*<[^>]*>/, "")).join(", "));
const published = computed(() =>
  ext.value?.publishedAt ? new Date(ext.value.publishedAt).toLocaleDateString(locale()) : null,
);

const readmeHtml = ref<string | null>(null);
const readmeState = ref<"loading" | "none" | "error" | "ok">("loading");

watch(
  () => ext.value?.repository,
  async (repo) => {
    readmeHtml.value = null;
    if (!repo) {
      readmeState.value = "none";
      return;
    }
    readmeState.value = "loading";
    try {
      const md = await readme(repo);
      if (repo !== ext.value?.repository) return; // something else was opened while waiting
      readmeHtml.value = md ? renderReadme(md, repo) : null;
      readmeState.value = md ? "ok" : "none";
    } catch {
      readmeState.value = "error";
    }
  },
  { immediate: true },
);

// links from the README open in the system browser, not in the app window
function onReadmeClick(e: MouseEvent) {
  const a = (e.target as HTMLElement).closest("a");
  if (!a) return;
  e.preventDefault();
  if (/^https?:/.test(a.href)) openUrl(a.href);
}
</script>

<template>
  <div class="page">
    <div v-if="!ext" class="missing muted">{{ t("Розширення «{id}» не знайдено", { id }) }}</div>

    <template v-else>
      <header class="hero">
        <ExtensionAvatar :id="ext.id" :name="ext.name" :size="72" />
        <div class="meta">
          <h1>{{ ext.name }}</h1>
          <p class="line muted">
            <span class="mono">{{ ext.id }}</span>
            <span>v{{ ext.version }}</span>
            <span v-if="authors">{{ authors }}</span>
            <span v-if="ext.downloadCount != null" class="num">↓ {{ formatCount(ext.downloadCount) }}</span>
            <span v-if="published">{{ published }}</span>
          </p>
          <p v-if="ext.description" class="desc">{{ ext.description }}</p>
          <div class="actions">
            <template v-if="isInstalled">
              <button class="btn" :disabled="store.busy !== null" @click="store.install(ext.id)">
                {{ busy ? t("Зачекай…") : t("Перевстановити") }}
              </button>
              <button class="btn danger" :disabled="store.busy !== null" @click="store.uninstall(ext.id)">{{ t("Видалити") }}</button>
            </template>
            <button v-else class="btn" :disabled="store.busy !== null" @click="store.install(ext.id)">
              {{ busy ? t("Встановлюю…") : t("Встановити") }}
            </button>
            <button v-if="ext.repository" class="btn ghost" @click="openUrl(ext.repository)">{{ t("Репозиторій") }} ↗</button>
          </div>
          <p v-if="store.error && !store.busy" class="err selectable">{{ store.error }}</p>
        </div>
      </header>

      <section class="glass box">
        <h3>{{ t("Що всередині") }}</h3>
        <ProvidesChips :provides="ext.provides" large />
        <p v-if="unsupported.length" class="muted note">
          {{ t("Tornos поки бере з розширень мови, граматики й теми. Решта — {rest} — з'явиться пізніше.", { rest: unsupported.map((p) => t(PROVIDES[p]?.label ?? p)).join(", ").toLowerCase() }) }}
        </p>
      </section>

      <article class="readme selectable" @click="onReadmeClick">
        <p v-if="readmeState === 'loading'" class="muted">{{ t("Завантажую README…") }}</p>
        <p v-else-if="readmeState === 'none'" class="muted">{{ t("README немає.") }}</p>
        <p v-else-if="readmeState === 'error'" class="muted">{{ t("Не вдалося завантажити README.") }}</p>
        <div v-else v-html="readmeHtml" />
      </article>
    </template>
  </div>
</template>

<style scoped>
.page {
  flex: 1;
  min-height: 0;
  padding: 1.6rem 2rem 2rem;
  overflow: auto;
}

.missing {
  display: grid;
  height: 100%;
  place-items: center;
}

.hero {
  display: flex;
  gap: 1.2rem;
  max-width: 900px;
}

.meta {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  min-width: 0;
}

h1 {
  font-size: 1.6rem;
}

.line {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem 1rem;
  margin: 0;
  font-size: 0.85rem;
}

.desc {
  margin: 0.2rem 0 0;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.4rem;
}

.err {
  margin: 0;
  color: var(--error-text);
  font-size: 0.85rem;
}

.box {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  max-width: 900px;
  margin-top: 1.5rem;
  padding: 1rem 1.2rem;
  box-sizing: border-box;
}

h3 {
  font-size: 0.8rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.note {
  margin: 0;
  font-size: 0.85rem;
}

/* README: content from GitHub, hence styles through :deep */
.readme {
  max-width: 900px;
  margin-top: 1.5rem;
  line-height: 1.6;
}

.readme :deep(h1),
.readme :deep(h2),
.readme :deep(h3) {
  margin: 1.4em 0 0.5em;
  padding-bottom: 0.3em;
  border-bottom: 1px solid var(--glass-border);
  text-transform: none;
  letter-spacing: normal;
}

.readme :deep(h1) {
  font-size: 1.5rem;
}

.readme :deep(h2) {
  font-size: 1.25rem;
}

.readme :deep(h3) {
  font-size: 1.05rem;
  border-bottom: none;
}

.readme :deep(a) {
  color: var(--link);
}

.readme :deep(img) {
  max-width: 100%;
  border-radius: 8px;
}

.readme :deep(code) {
  padding: 0.1em 0.35em;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.25);
  font-family: var(--font-mono);
  font-size: 0.88em;
}

.readme :deep(pre) {
  padding: 0.9rem 1rem;
  overflow: auto;
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-sm);
  background: rgba(0, 0, 0, 0.25);
}

.readme :deep(pre code) {
  padding: 0;
  background: none;
}

.readme :deep(blockquote) {
  margin: 1em 0;
  padding: 0.2em 1em;
  border-left: 3px solid var(--float-border);
  color: var(--gray);
}

.readme :deep(table) {
  border-collapse: collapse;
}

.readme :deep(th),
.readme :deep(td) {
  padding: 0.4em 0.8em;
  border: 1px solid var(--glass-border);
}
</style>
