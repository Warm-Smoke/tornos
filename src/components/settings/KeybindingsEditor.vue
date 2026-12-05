<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { settings } from "../../settings";
import { t } from "../../i18n";
import { commandLabel, useCommands, type Command } from "../../editor/commands";
import { comboFromEvent, conflictsWith, isCustomized, keysFor, normalize, recordingKeys } from "../../editor/keybindings";
import { fuzzy } from "../../editor/fuzzy";

const commands = useCommands();
const query = ref("");

const rows = computed(() => {
  const q = query.value.trim();
  return commands
    .map((c) => ({ c, label: commandLabel(c), keys: keysFor(c.id) }))
    .filter((r) => !q || fuzzy(q, r.label) || r.keys.some((k) => k.toLowerCase().includes(q.toLowerCase())) || r.c.id.includes(q));
});

const labelOf = (id: string) => {
  const c = commands.find((x) => x.id === id);
  return c ? commandLabel(c) : id;
};

// ───── recording a new combination ─────
// The first combination; if another one is pressed within a second, it's a chord (Ctrl+K Ctrl+T).
const recordingFor = ref<string | null>(null);
const recorded = ref<string[]>([]);
let chordTimer: number | undefined;

const preview = computed(() => recorded.value.join(" "));
const conflicts = computed(() => (recordingFor.value && preview.value ? conflictsWith(preview.value, recordingFor.value) : []));

function startRecording(c: Command) {
  recordingFor.value = c.id;
  recorded.value = [];
  recordingKeys.value = true;
  window.addEventListener("keydown", onRecordKey, true);
}

function stopRecording() {
  clearTimeout(chordTimer);
  window.removeEventListener("keydown", onRecordKey, true);
  recordingKeys.value = false;
  recordingFor.value = null;
  recorded.value = [];
}

function commit() {
  const id = recordingFor.value;
  const seq = preview.value;
  if (id && seq) {
    const current = keysFor(id).map(normalize);
    if (!current.includes(normalize(seq))) settings.keybindings[id] = [...current, normalize(seq)];
  }
  stopRecording();
}

function onRecordKey(e: KeyboardEvent) {
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.key === "Escape" && !e.ctrlKey && !e.shiftKey && !e.altKey) return stopRecording();
  if (e.key === "Enter" && recorded.value.length) return commit();
  const combo = comboFromEvent(e);
  if (!combo) return;
  clearTimeout(chordTimer);
  recorded.value = recorded.value.length >= 2 ? [combo] : [...recorded.value, combo];
  // the second part of a chord — save right away; after the first, wait a bit
  if (recorded.value.length === 2) commit();
  else chordTimer = window.setTimeout(commit, 1200);
}

function remove(id: string, seq: string) {
  settings.keybindings[id] = keysFor(id).filter((k) => normalize(k) !== normalize(seq));
}

function reset(id: string) {
  delete settings.keybindings[id];
}

onBeforeUnmount(stopRecording);
</script>

<template>
  <div class="keys">
    <input v-model="query" class="input search" :placeholder="t('Пошук команди або клавіш')" spellcheck="false" />

    <div class="table">
      <div v-for="r in rows" :key="r.c.id" class="line" :class="{ custom: isCustomized(r.c.id) }">
        <div class="cmd">
          <span>{{ r.label }}</span>
          <span class="id muted mono">{{ r.c.id }}</span>
        </div>
        <div class="combos">
          <template v-if="recordingFor === r.c.id">
            <span class="recording">
              {{ preview || t("Натисни комбінацію…") }}
            </span>
            <span class="muted small">{{ t("Esc — скасувати") }}</span>
          </template>
          <template v-else>
            <span v-for="k in r.keys" :key="k" class="kbd">
              {{ k }}
              <button class="x" :title="t('Прибрати')" @click="remove(r.c.id, k)">×</button>
            </span>
            <span v-if="!r.keys.length && r.c.native" class="muted small" :title="t('Обробляє сам редактор')">
              {{ r.c.native }} · {{ t("редактор") }}
            </span>
            <button class="act" :title="t('Додати комбінацію')" @click="startRecording(r.c)">+</button>
            <button v-if="isCustomized(r.c.id)" class="act" :title="t('Як було')" @click="reset(r.c.id)">↺</button>
          </template>
        </div>
        <div v-if="recordingFor === r.c.id && conflicts.length" class="conflict">
          {{ t("Уже зайнято:") }} {{ conflicts.map(labelOf).join(", ") }}
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.keys {
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
}

.search {
  width: 100%;
  max-width: 420px;
}

.line {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.2rem 1rem;
  padding: 0.5rem 0.4rem;
  border-bottom: 1px solid var(--glass-border);
}

.line.custom .cmd span:first-child {
  color: var(--git-modified);
}

.cmd {
  display: flex;
  flex-direction: column;
  min-width: 0;
  font-size: 0.9rem;
}

.id {
  font-size: 0.72rem;
}

.combos {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0.3rem;
}

.kbd {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  height: 1.6rem;
  padding: 0 0.2rem 0 0.55rem;
  border: 1px solid var(--glass-border);
  border-radius: 7px;
  background: var(--glass);
  font-family: var(--font-mono);
  font-size: 0.78rem;
}

.x,
.act {
  display: grid;
  place-items: center;
  width: 1.3rem;
  height: 1.3rem;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: none;
  color: var(--gray);
  font: inherit;
  cursor: pointer;
}

.x {
  opacity: 0;
}

.kbd:hover .x {
  opacity: 1;
}

.act {
  width: 1.6rem;
  height: 1.6rem;
  opacity: 0;
}

.line:hover .act {
  opacity: 1;
}

.x:hover,
.act:hover {
  background: var(--hover-strong);
  color: var(--gray-light);
}

.recording {
  padding: 0.2rem 0.7rem;
  border: 1px dashed var(--gray);
  border-radius: 7px;
  font-family: var(--font-mono);
  font-size: 0.8rem;
  animation: pulse 1.2s ease-in-out infinite;
}

@keyframes pulse {
  50% {
    border-color: var(--float-border);
  }
}

.small {
  font-size: 0.75rem;
}

.conflict {
  grid-column: 1 / -1;
  color: var(--git-modified);
  font-size: 0.78rem;
}
</style>
