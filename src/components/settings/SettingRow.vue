<script setup lang="ts">
// A settings row: name and description on the left, the control on the right.
defineProps<{ label: string; hint?: string; modified?: boolean }>();
defineEmits<{ reset: [] }>();
</script>

<template>
  <div class="row" :class="{ modified }">
    <div class="text">
      <div class="label">
        {{ label }}
        <button v-if="modified" class="reset" title="↺" @click="$emit('reset')">↺</button>
      </div>
      <div v-if="hint" class="hint muted">{{ hint }}</div>
    </div>
    <div class="control"><slot /></div>
  </div>
</template>

<style scoped>
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1.5rem;
  padding: 0.75rem 0.2rem;
  border-bottom: 1px solid var(--glass-border);
}

.row:last-child {
  border-bottom: none;
}

.text {
  min-width: 0;
}

.label {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.92rem;
  font-weight: 550;
}

/* changed from the default — a mark on the left, like VS Code */
.modified .label::before {
  content: "";
  width: 3px;
  height: 0.9rem;
  margin-left: -0.55rem;
  border-radius: 2px;
  background: var(--git-modified);
}

.reset {
  padding: 0 0.3rem;
  border: none;
  border-radius: 6px;
  background: none;
  color: var(--gray);
  font: inherit;
  cursor: pointer;
  opacity: 0;
}

.row:hover .reset {
  opacity: 1;
}

.reset:hover {
  background: var(--hover);
  color: var(--gray-light);
}

.hint {
  margin-top: 0.2rem;
  font-size: 0.8rem;
  line-height: 1.4;
}

.control {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.4rem;
}

.control :deep(.input) {
  height: 2.2rem;
}


.control :deep(input[type="number"].input) {
  width: 5.5rem;
}
</style>
