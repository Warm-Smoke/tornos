<script setup lang="ts" generic="T extends string | number">
// A dropdown in the kit's style. The native <select> in WebKitGTK opens a system (GTK) menu
// that CSS can't style, so we draw the list ourselves.
// Keyboard: ↑/↓ — choose, Enter/Space — open or confirm, Esc — close, a letter — jump to an item.
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";

export interface SelectOption<V> {
  value: V;
  label: string;
  /** gray hint on the right (e.g. where a theme comes from) */
  detail?: string;
}

const model = defineModel<T>({ required: true });
const props = defineProps<{ options: SelectOption<T>[]; minWidth?: string }>();

const open = ref(false);
const active = ref(0);
const button = ref<HTMLButtonElement>();
const list = ref<HTMLElement>();
const pos = ref({ left: 0, top: 0, width: 0, maxHeight: 300, up: false });

const current = computed(() => props.options.find((o) => o.value === model.value));

function place() {
  const r = button.value!.getBoundingClientRect();
  const below = window.innerHeight - r.bottom - 12;
  const above = r.top - 12;
  // downwards if there is enough room there, or more room than above
  const up = below < 180 && above > below;
  pos.value = {
    left: r.left,
    top: up ? r.top - 4 : r.bottom + 4,
    width: r.width,
    maxHeight: Math.max(120, Math.min(320, up ? above : below)),
    up,
  };
}

async function show() {
  if (open.value) return;
  place();
  active.value = Math.max(0, props.options.findIndex((o) => o.value === model.value));
  open.value = true;
  await nextTick();
  scrollToActive();
  window.addEventListener("mousedown", onOutside, true);
  window.addEventListener("resize", hide);
  window.addEventListener("blur", hide);
  // the settings page scrolled — the menu would detach from its button
  window.addEventListener("scroll", onScroll, true);
}

function hide() {
  if (!open.value) return;
  open.value = false;
  window.removeEventListener("mousedown", onOutside, true);
  window.removeEventListener("resize", hide);
  window.removeEventListener("blur", hide);
  window.removeEventListener("scroll", onScroll, true);
}

function onScroll(e: Event) {
  if (!list.value?.contains(e.target as Node)) hide();
}

function onOutside(e: MouseEvent) {
  const t = e.target as Node;
  if (!list.value?.contains(t) && !button.value?.contains(t)) hide();
}

function pick(i: number) {
  const o = props.options[i];
  if (o) model.value = o.value;
  hide();
  button.value?.focus();
}

function scrollToActive() {
  list.value?.querySelector<HTMLElement>(`[data-i="${active.value}"]`)?.scrollIntoView({ block: "nearest" });
}

watch(active, () => nextTick(scrollToActive));

function onKey(e: KeyboardEvent) {
  const n = props.options.length;
  if (!n) return;
  switch (e.key) {
    case "ArrowDown":
    case "ArrowUp": {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      if (!open.value) return void show();
      active.value = (active.value + step + n) % n;
      return;
    }
    case "Home":
    case "End":
      if (!open.value) return;
      e.preventDefault();
      active.value = e.key === "Home" ? 0 : n - 1;
      return;
    case "Enter":
    case " ":
      e.preventDefault();
      if (open.value) pick(active.value);
      else show();
      return;
    case "Escape":
    case "Tab":
      if (open.value) {
        if (e.key === "Escape") e.preventDefault();
        hide();
      }
      return;
    default:
      // a letter — to the first item starting with it
      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        const ch = e.key.toLowerCase();
        const from = open.value ? active.value + 1 : 0;
        for (let k = 0; k < n; k++) {
          const i = (from + k) % n;
          if (props.options[i].label.toLowerCase().startsWith(ch)) {
            if (open.value) active.value = i;
            else model.value = props.options[i].value;
            break;
          }
        }
      }
  }
}

onBeforeUnmount(hide);
</script>

<template>
  <button
    ref="button"
    type="button"
    class="select input"
    :class="{ open }"
    :style="{ minWidth: minWidth ?? '12rem' }"
    role="combobox"
    :aria-expanded="open"
    aria-haspopup="listbox"
    @click="open ? hide() : show()"
    @keydown="onKey"
  >
    <span class="value">{{ current?.label ?? "" }}</span>
    <svg class="chevron" viewBox="0 0 16 16"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
  </button>

  <Teleport to="body">
    <ul
      v-if="open"
      ref="list"
      class="select-menu floating"
      :class="{ up: pos.up }"
      role="listbox"
      :style="{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        minWidth: `${pos.width}px`,
        maxHeight: `${pos.maxHeight}px`,
      }"
    >
      <li
        v-for="(o, i) in options"
        :key="String(o.value)"
        :data-i="i"
        class="opt"
        :class="{ active: i === active, selected: o.value === model }"
        role="option"
        :aria-selected="o.value === model"
        @mousemove="active = i"
        @mousedown.prevent
        @click="pick(i)"
      >
        <svg class="check" viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
        <span class="label">{{ o.label }}</span>
        <span v-if="o.detail" class="detail muted">{{ o.detail }}</span>
      </li>
    </ul>
  </Teleport>
</template>

<style scoped>
.select {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  max-width: 22rem;
  padding: 0 0.6rem 0 0.9rem;
  text-align: left;
  cursor: pointer;
}

.select.open {
  border-color: var(--gray);
}

.value {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.chevron {
  flex: 0 0 14px;
  width: 14px;
  height: 14px;
  color: var(--gray);
  transition: transform 0.15s var(--ease);
}

.select.open .chevron {
  transform: rotate(180deg);
}

/* the menu is teleported to body, so the styles have no scoped parent restriction */
.select-menu {
  position: fixed;
  z-index: 1100;
  margin: 0;
  padding: 4px;
  overflow: auto;
  border-radius: var(--radius-sm);
  list-style: none;
  box-sizing: border-box;
  animation: drop 0.12s var(--ease-out);
}

.select-menu.up {
  transform: translateY(-100%);
  animation-name: rise;
}

@keyframes drop {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
}

@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(calc(-100% + 4px));
  }
}

.opt {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  height: 2rem;
  padding: 0 0.7rem 0 0.45rem;
  border-radius: 8px;
  color: var(--gray-light);
  font-size: 0.88rem;
  white-space: nowrap;
  cursor: pointer;
}

.opt.active {
  background: var(--hover);
}

.check {
  flex: 0 0 14px;
  width: 14px;
  height: 14px;
  opacity: 0;
}

.opt.selected .check {
  opacity: 1;
}

.label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.detail {
  margin-left: auto;
  padding-left: 1rem;
  font-size: 0.75rem;
}
</style>
