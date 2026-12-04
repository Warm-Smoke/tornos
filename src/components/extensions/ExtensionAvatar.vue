<script setup lang="ts">
import { computed } from "vue";

// Іконок у реєстрі Zed немає: рисуємо літеру з м'яким відтінком, сталим для кожного id
const props = defineProps<{ id: string; name: string; size?: number }>();

const hue = computed(() => [...props.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7));
const letter = computed(() => (props.name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase());
</script>

<template>
  <span
    class="avatar"
    :style="{
      '--size': `${size ?? 36}px`,
      background: `hsl(${hue} 18% 30%)`,
      color: `hsl(${hue} 30% 82%)`,
    }"
  >
    {{ letter }}
  </span>
</template>

<style scoped>
.avatar {
  display: grid;
  flex: 0 0 var(--size);
  place-items: center;
  width: var(--size);
  height: var(--size);
  border: 1px solid var(--glass-border);
  border-radius: calc(var(--size) * 0.3);
  font-size: calc(var(--size) * 0.45);
  font-weight: 650;
}
</style>
