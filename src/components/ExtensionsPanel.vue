<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { t } from "../i18n";
import { FILTERS, useExtensions } from "../stores/extensions";
import { syntaxState } from "../editor/syntax";
import ExtensionItem from "./extensions/ExtensionItem.vue";

const store = useExtensions();

// the catalog is big (~1000): show it in pages
const PAGE = 60;
const shown = ref(PAGE);
const showInstalled = ref(true);

const catalog = computed(() => store.catalog.slice(0, shown.value));

let timer: number | undefined;
watch(
  () => [store.query, store.provides],
  () => {
    shown.value = PAGE;
    clearTimeout(timer);
    timer = window.setTimeout(store.search, 300);
  },
);

onMounted(() => {
  store.loadInstalled();
  if (!store.catalog.length) store.search();
});
</script>

<template>
  <div class="ext">
    <div class="top">
      <input v-model="store.query" class="input" :placeholder="t('Пошук у каталозі Zed')" spellcheck="false" />
      <div class="filters">
        <button
          v-for="f in FILTERS"
          :key="f.id"
          class="chip-btn"
          :class="{ active: store.provides === f.id }"
          @click="store.provides = f.id"
        >
          {{ t(f.label) }}
        </button>
      </div>
    </div>

    <div class="scroll">
      <p v-if="store.error" class="err selectable">{{ store.error }}</p>
      <p v-for="e in syntaxState.errors" :key="e" class="err selectable">{{ e }}</p>

      <section v-if="store.installedMatching.length">
        <button class="section" @click="showInstalled = !showInstalled">
          <svg :class="{ open: showInstalled }" viewBox="0 0 16 16"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
          {{ t("Встановлені") }} <span class="muted num">{{ store.installedMatching.length }}</span>
        </button>
        <ul v-show="showInstalled">
          <ExtensionItem v-for="e in store.installedMatching" :key="e.id" :ext="store.find(e.id) ?? e" />
        </ul>
      </section>

      <section>
        <div class="section static">
          {{ t("Каталог") }}
          <span class="muted num">{{ store.loading ? "…" : store.catalog.length }}</span>
        </div>
        <ul>
          <ExtensionItem v-for="e in catalog" :key="e.id" :ext="e" />
        </ul>
        <button v-if="store.catalog.length > shown" class="btn ghost more" @click="shown += PAGE">
          {{ t("Показати ще {n}", { n: Math.min(PAGE, store.catalog.length - shown) }) }}
        </button>
        <p v-if="!store.loading && !store.catalog.length && !store.error" class="muted hint">{{ t("Нічого не знайдено") }}</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.ext {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.top {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  padding: 0.4rem 0.6rem 0.5rem;
}

.top .input {
  width: 100%;
  height: 2.2rem;
}

.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.filters .chip-btn {
  height: 1.6rem;
  padding: 0 0.6rem;
  font-size: 0.75rem;
}

.scroll {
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
  gap: 0.35rem;
  width: 100%;
  margin-top: 0.4rem;
  padding: 0.35rem 0.4rem;
  border: none;
  background: none;
  color: var(--gray-light);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 650;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  cursor: pointer;
}

.section.static {
  cursor: default;
}

.section svg {
  width: 12px;
  height: 12px;
  transition: transform 0.15s var(--ease);
}

.section svg.open {
  transform: rotate(90deg);
}

.more {
  width: 100%;
  height: 2rem;
  font-size: 0.82rem;
}

.err {
  margin: 0.4rem 0.4rem;
  color: var(--error-text);
  font-size: 0.8rem;
  word-break: break-word;
}

.hint {
  margin: 0.5rem 0.6rem;
  font-size: 0.85rem;
}
</style>
