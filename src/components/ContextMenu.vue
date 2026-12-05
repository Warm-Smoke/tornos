<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";

// A floating menu by the cursor. Closes on an outside click, Esc or choosing an item.
export interface MenuItem {
  label: string;
  hint?: string;
  action?: () => void;
  separator?: boolean;
}

const props = defineProps<{ x: number; y: number; items: MenuItem[] }>();
const emit = defineEmits<{ close: [] }>();

const el = ref<HTMLElement>();
const pos = ref({ x: props.x, y: props.y });

function pick(item: MenuItem) {
  emit("close");
  item.action?.();
}

function onDown(e: MouseEvent) {
  if (!el.value?.contains(e.target as Node)) emit("close");
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") emit("close");
}

onMounted(async () => {
  await nextTick();
  // don't go past the window edge
  const r = el.value!.getBoundingClientRect();
  pos.value = {
    x: Math.min(props.x, window.innerWidth - r.width - 8),
    y: Math.min(props.y, window.innerHeight - r.height - 8),
  };
  window.addEventListener("mousedown", onDown, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("blur", () => emit("close"), { once: true });
});
onBeforeUnmount(() => {
  window.removeEventListener("mousedown", onDown, true);
  window.removeEventListener("keydown", onKey, true);
});
</script>

<template>
  <Teleport to="body">
    <div ref="el" class="menu floating" role="menu" :style="{ left: `${pos.x}px`, top: `${pos.y}px` }" @contextmenu.prevent>
      <template v-for="(item, i) in items" :key="i">
        <hr v-if="item.separator" />
        <button v-else class="entry" role="menuitem" @click="pick(item)">
          <span>{{ item.label }}</span>
          <span v-if="item.hint" class="muted hint">{{ item.hint }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.menu {
  position: fixed;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  min-width: 200px;
  padding: 5px;
  border-radius: var(--radius-sm);
  animation: pop 0.12s var(--ease-out);
}

@keyframes pop {
  from {
    opacity: 0;
    transform: scale(0.97);
  }
}

.entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1.5rem;
  height: 1.9rem;
  padding: 0 0.7rem;
  border: none;
  border-radius: 8px;
  background: none;
  color: var(--gray-light);
  font: inherit;
  font-size: 0.86rem;
  text-align: left;
  cursor: pointer;
}

.entry:hover {
  background: var(--hover);
}

.hint {
  font-size: 0.75rem;
}

hr {
  width: 100%;
  margin: 4px 0;
  border: none;
  border-top: 1px solid var(--glass-border);
}
</style>
