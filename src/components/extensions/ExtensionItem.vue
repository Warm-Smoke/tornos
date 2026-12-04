<script setup lang="ts">
import { computed } from "vue";
import { t } from "../../i18n";
import { formatCount, useExtensions, type ExtensionInfo } from "../../stores/extensions";
import { useWorkspace } from "../../stores/workspace";
import ExtensionAvatar from "./ExtensionAvatar.vue";
import ProvidesChips from "./ProvidesChips.vue";

const props = defineProps<{ ext: ExtensionInfo }>();
const store = useExtensions();
const ws = useWorkspace();

const isInstalled = computed(() => store.installedIds.has(props.ext.id));
const isOpen = computed(() => ws.activePath === `ext:${props.ext.id}`);
</script>

<template>
  <li class="item" :class="{ active: isOpen }" @click="ws.openExtension(ext.id, ext.name)">
    <ExtensionAvatar :id="ext.id" :name="ext.name" />
    <div class="body">
      <div class="head">
        <span class="name">{{ ext.name }}</span>
        <span v-if="ext.downloadCount != null" class="muted num small">↓{{ formatCount(ext.downloadCount) }}</span>
      </div>
      <p v-if="ext.description" class="desc muted">{{ ext.description }}</p>
      <div class="foot">
        <ProvidesChips :provides="ext.provides" />
        <span v-if="isInstalled" class="small muted installed">✓</span>
        <button
          v-else
          class="btn install"
          :disabled="store.busy !== null"
          @click.stop="store.install(ext.id)"
        >
          {{ store.busy === ext.id ? "…" : t("Встановити") }}
        </button>
      </div>
    </div>
  </li>
</template>

<style scoped>
.item {
  display: flex;
  gap: 0.6rem;
  padding: 0.55rem 0.6rem;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.item:hover {
  background: var(--hover);
}

.item.active {
  background: var(--thumb);
  box-shadow: var(--thumb-shadow);
}

.body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.2rem;
  min-width: 0;
}

.head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.4rem;
}

.name {
  overflow: hidden;
  font-size: 0.9rem;
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.small {
  flex: 0 0 auto;
  font-size: 0.72rem;
}

.desc {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  font-size: 0.8rem;
  line-height: 1.35;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.4rem;
  margin-top: 0.15rem;
}

.btn.install {
  flex: 0 0 auto;
  height: 1.6rem;
  padding: 0 0.6rem;
  font-size: 0.75rem;
  opacity: 0;
}

.item:hover .btn.install,
.btn.install:disabled {
  opacity: 1;
}

.installed {
  font-size: 0.85rem;
}
</style>
