<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from "vue";
import FileTree from "./FileTree.vue";
import ExtensionsPanel from "./ExtensionsPanel.vue";

const views = [
  { id: "files", label: "Файли" },
  { id: "extensions", label: "Розширення" },
] as const;
type View = (typeof views)[number]["id"];

const view = ref<View>("files");

// повзунок .segmented-thumb з кіта рухаємо самі
const btns = ref<HTMLElement[]>([]);
const thumb = ref({ x: 0, w: 0 });
async function moveThumb() {
  await nextTick();
  const el = btns.value[views.findIndex((v) => v.id === view.value)];
  if (el) thumb.value = { x: el.offsetLeft - 4, w: el.offsetWidth };
}
watch(view, moveThumb);
onMounted(moveThumb);
</script>

<template>
  <aside class="sidebar floating">
    <div class="segmented switch" role="tablist">
      <span class="segmented-thumb" :style="{ width: `${thumb.w}px`, transform: `translateX(${thumb.x}px)` }" />
      <button
        v-for="v in views"
        :key="v.id"
        ref="btns"
        class="segmented-btn"
        role="tab"
        :aria-selected="view === v.id"
        @click="view = v.id"
      >
        {{ v.label }}
      </button>
    </div>
    <FileTree v-show="view === 'files'" />
    <ExtensionsPanel v-if="view === 'extensions'" />
  </aside>
</template>

<style scoped>
.sidebar {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.switch {
  display: flex;
  margin: 0.6rem 0.6rem 0.2rem;
}

.switch .segmented-btn {
  flex: 1;
  min-width: 0;
  padding: 0.4rem 0.5rem;
  font-size: 0.85rem;
}
</style>
