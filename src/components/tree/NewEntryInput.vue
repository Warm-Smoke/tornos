<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { t } from "../../i18n";
import { useWorkspace } from "../../stores/workspace";
import { fileIcon, folderIcon } from "../../editor/icons";

// A row with a field in the tree: Enter — create, Esc or an outside click — cancel
const props = defineProps<{ depth: number }>();
const ws = useWorkspace();

const name = ref("");
const input = ref<HTMLInputElement>();
const isDir = computed(() => ws.creating?.isDir ?? false);
const icon = computed(() => (isDir.value ? folderIcon(name.value, false) : fileIcon(name.value || "file")));

onMounted(() => input.value?.focus());

let done = false;
function submit() {
  if (done) return;
  done = true;
  ws.finishCreate(name.value);
}
function cancel() {
  if (done) return;
  done = true;
  ws.creating = null;
}
</script>

<template>
  <li class="new" :style="{ paddingLeft: `${0.6 + props.depth * 0.9}rem` }">
    <span class="spacer" />
    <img class="icon" :src="icon" alt="" />
    <input
      ref="input"
      v-model="name"
      class="field"
      spellcheck="false"
      :placeholder="isDir ? t('назва папки') : t('назва файлу (можна a/b/c.ts)')"
      @keydown.enter.prevent="submit"
      @keydown.esc.prevent="cancel"
      @blur="name.trim() ? submit() : cancel()"
    />
  </li>
</template>

<style scoped>
.new {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  height: 1.75rem;
  padding-right: 0.4rem;
}

.spacer {
  flex: 0 0 14px;
}

.icon {
  flex: 0 0 16px;
  width: 16px;
  height: 16px;
}

.field {
  flex: 1;
  min-width: 0;
  height: 1.45rem;
  padding: 0 0.4rem;
  border: 1px solid var(--gray);
  border-radius: 6px;
  outline: none;
  background: rgba(0, 0, 0, 0.3);
  color: var(--gray-light);
  font: inherit;
  font-size: 0.88rem;
}
</style>
