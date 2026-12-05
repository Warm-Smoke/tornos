<script setup lang="ts">
import { PROVIDES } from "../../stores/extensions";
import { t } from "../../i18n";

// What an extension provides. What Tornos can't do yet is dimmed.
defineProps<{ provides: string[]; large?: boolean }>();

const info = (p: string) => PROVIDES[p] ?? { label: p, supported: false };
</script>

<template>
  <span class="chips" :class="{ large }">
    <span
      v-for="p in provides"
      :key="p"
      class="chip"
      :class="{ off: !info(p).supported }"
      :title="info(p).supported ? t('Tornos це вже вміє') : t('Tornos цього ще не вміє')"
    >
      {{ t(info(p).label) }}
    </span>
  </span>
</template>

<style scoped>
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.chip {
  padding: 1px 7px;
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-pill);
  background: var(--hover);
  color: var(--gray-light);
  font-size: 0.7rem;
  line-height: 1.4;
}

.chip.off {
  background: transparent;
  color: var(--gray);
  opacity: 0.7;
}

.large .chip {
  padding: 3px 10px;
  font-size: 0.8rem;
}
</style>
