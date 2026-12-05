<script setup lang="ts">
// A yes/no switch. The kit doesn't have one — kept here, in the .segmented-thumb style.
const model = defineModel<boolean>({ required: true });
defineProps<{ label?: string }>();
</script>

<template>
  <button class="switch" role="switch" :aria-checked="model" :aria-label="label" @click="model = !model">
    <span class="knob" />
  </button>
</template>

<style scoped>
.switch {
  position: relative;
  flex: 0 0 auto;
  width: 2.6rem;
  height: 1.45rem;
  padding: 0;
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-pill);
  background: rgba(0, 0, 0, 0.25);
  cursor: pointer;
  transition: background-color 0.2s ease;
}

.switch[aria-checked="true"] {
  background: var(--hover-strong);
}

.knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: calc(1.45rem - 6px);
  height: calc(1.45rem - 6px);
  border-radius: 50%;
  background: var(--gray);
  box-shadow: var(--thumb-shadow);
  transition:
    transform 0.2s var(--ease),
    background-color 0.2s ease;
}

.switch[aria-checked="true"] .knob {
  background: var(--gray-light);
  transform: translateX(1.15rem);
}

.switch:focus-visible {
  outline: 2px solid var(--gray-light);
  outline-offset: 2px;
}
</style>
