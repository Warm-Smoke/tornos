<script setup lang="ts">
import { nextTick, onBeforeUpdate, ref, watch } from "vue";
import { useWorkspace } from "../stores/workspace";

const ws = useWorkspace();

// повзунок під активною вкладкою, як .segmented-thumb у кіті
const tabEls = ref<Record<string, HTMLElement>>({});
const thumb = ref({ x: 0, w: 0, visible: false });

onBeforeUpdate(() => (tabEls.value = {}));

async function moveThumb() {
  await nextTick();
  const el = ws.activePath ? tabEls.value[ws.activePath] : undefined;
  thumb.value = el ? { x: el.offsetLeft, w: el.offsetWidth, visible: true } : { ...thumb.value, visible: false };
  el?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

watch(() => [ws.activePath, ws.tabs.length, ws.tabs.map((t) => t.dirty).join()], moveThumb, { immediate: true });

function onMiddle(e: MouseEvent, path: string) {
  if (e.button === 1) ws.closeTab(path);
}
</script>

<template>
  <div v-if="ws.tabs.length" class="tabs" role="tablist">
    <span
      class="thumb"
      :class="{ visible: thumb.visible }"
      :style="{ width: `${thumb.w}px`, transform: `translateX(${thumb.x}px)` }"
    />
    <div
      v-for="t in ws.tabs"
      :key="t.path"
      :ref="(el) => el && (tabEls[t.path] = el as HTMLElement)"
      class="tab"
      role="tab"
      :aria-selected="t.path === ws.activePath"
      :title="t.path"
      @click="ws.activePath = t.path"
      @auxclick="onMiddle($event, t.path)"
    >
      <svg v-if="t.kind === 'extension'" class="kind" viewBox="0 0 16 16"><path d="M6 2.5h4v2a1.25 1.25 0 1 0 2.5 0v-2H14V7h-2a1.25 1.25 0 1 0 0 2.5h2V14H9.5v-2a1.25 1.25 0 1 0-2.5 0v2H2.5V9.5h2a1.25 1.25 0 1 0 0-2.5h-2V2.5z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" /></svg>
      <span class="name">{{ t.name }}</span>
      <button class="close" :class="{ dirty: t.dirty }" title="Закрити" @click.stop="ws.closeTab(t.path)">
        <span class="dot" />
        <svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7m0-7l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.tabs {
  position: relative;
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
  margin: 0.5rem 0.5rem 0;
  padding: 4px;
  overflow-x: auto;
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-md);
  background: var(--glass);
}

.tabs::-webkit-scrollbar {
  height: 0;
}

.thumb {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 0;
  border-radius: var(--radius-sm);
  background: var(--thumb);
  box-shadow: var(--thumb-shadow);
  opacity: 0;
  transition:
    transform 0.2s var(--ease),
    width 0.2s var(--ease),
    opacity 0.15s ease;
}

.thumb.visible {
  opacity: 1;
}

.tab {
  position: relative;
  z-index: 1;
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.3rem;
  height: 2rem;
  padding: 0 0.35rem 0 0.9rem;
  border-radius: var(--radius-sm);
  color: var(--gray);
  font-size: 0.88rem;
  cursor: pointer;
  transition: color 0.2s ease;
}

.tab:hover,
.tab[aria-selected="true"] {
  color: var(--gray-light);
}

.kind {
  width: 13px;
  height: 13px;
  opacity: 0.8;
}

.close {
  position: relative;
  display: grid;
  place-items: center;
  width: 1.4rem;
  height: 1.4rem;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: none;
  color: inherit;
  cursor: pointer;
}

.close svg {
  width: 13px;
  height: 13px;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.close:hover {
  background: var(--hover);
}

.tab:hover .close svg,
.tab[aria-selected="true"] .close svg {
  opacity: 1;
}

/* незбережений файл: крапка замість хрестика, хрестик при наведенні */
.dot {
  position: absolute;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--gray-light);
  opacity: 0;
}

.close.dirty .dot {
  opacity: 1;
}

.close.dirty svg {
  opacity: 0 !important;
}

.close.dirty:hover .dot {
  opacity: 0;
}

.close.dirty:hover svg {
  opacity: 1 !important;
}
</style>
