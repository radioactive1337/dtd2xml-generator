<template>
  <nav role="tablist" class="left-tabs-bar" :aria-label="tools ? 'Инструменты' : 'Этапы генерации'">
    <button
      v-for="(tab, index) in tabs"
      :id="'left-tab-' + tab.id"
      :key="tab.id"
      role="tab"
      :aria-selected="activeTab === tab.id"
      :tabindex="(tabs.some(t => t.id === activeTab) ? activeTab === tab.id : index === 0) ? 0 : -1"
      @click="$emit('update:activeTab', tab.id)"
      @keydown="$emit('tab-keydown', $event, tab.id)"
    >
      <UiIcon v-if="tools" :name="tab.id" />
      <span v-else class="number">{{ index + 1 }}</span>
      {{ tab.label }}
      <span v-if="tab.id === 'data' && showDataBadge" class="warn" role="img"
            :aria-label="dataTabBadgeLabel" :title="dataTabBadgeLabel">!</span>
      <span v-if="tab.id === 'results' && resultsTabBadge" :class="resultsTabBadge" role="img"
            :aria-label="resultsTabBadgeLabel" :title="resultsTabBadgeLabel">
        {{ resultsTabBadge === 'ok' ? '✓' : errorCount || '!' }}
      </span>
    </button>
  </nav>
</template>

<script setup>
import UiIcon from '../UiIcon.vue'
defineProps({
  tabs: { type: Array, required: true },
  activeTab: String,
  tools: Boolean,
  errorCount: Number,
  showDataBadge: Boolean,
  dataTabBadgeLabel: String,
  resultsTabBadge: String,
  resultsTabBadgeLabel: String,
})
defineEmits(['update:activeTab', 'tab-keydown'])
</script>

<style scoped>
nav {
  display: flex;
  flex: none;
  border-bottom: 1px solid var(--border);
  container-type: inline-size;
}
button {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 10px 3px;
  background: transparent;
  color: var(--text-muted);
  font-size: 13px;
  border-radius: 0;
  border-bottom: 2px solid transparent;
}
button:hover { background: var(--surface-hover); }
button[aria-selected=true] { color: var(--text); background: var(--bg); border-color: var(--accent); }
.number { color: var(--text-muted); font: 12px var(--font-mono); }
[aria-selected=true] .number { color: var(--accent); }
[role=img] { font-weight: 600; font-size: 12px; }
.warn { color: var(--warning); }
.error { color: var(--danger); }
.ok { color: var(--success); }
@container (max-width: 380px) {
  button { font-size: 12px; gap: 3px; padding-inline: 1px; }
  svg { display: none; }
}
</style>
