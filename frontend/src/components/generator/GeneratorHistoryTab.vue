<template>
  <div class="tab-pane">
    <section v-if="history.length" class="history-section">
      <div class="history-header">
        <h3 class="history-title">История генераций</h3>
        <button type="button" class="btn-link" @click="$emit('clear-history')">
          Очистить
        </button>
      </div>
      <ul class="history-list">
        <li v-for="entry in history" :key="entry.id" class="history-item">
          <div class="history-item-main">
            <span class="history-type" :class="`history-type--${entry.type}`">
              {{ typeLabel(entry) }}
            </span>
            <span class="history-meta">
              <span class="history-time">{{ formatTimestamp(entry.timestamp) }}</span>
              <span v-if="entry.root_element" class="history-root">{{ entry.root_element }}</span>
              <span v-if="entry.node_count != null" class="history-nodes">
                {{ formatNodes(entry.node_count) }}
              </span>
            </span>
            <small v-if="!entry.xml_text">XML больше 256 КиБ. После перезагрузки остались только сведения о документе.</small>
          </div>
          <div class="history-actions">
            <button type="button" :disabled="!entry.xml_text" class="btn-secondary btn-sm" @click="$emit('restore', entry)">
              Восстановить
            </button>
            <button
              type="button"
              class="btn-secondary btn-sm btn-icon"
              title="Удалить"
              aria-label="Удалить из истории"
              @click="$emit('remove', entry.id)"
            >
              ×
            </button>
          </div>
        </li>
      </ul>
      <p class="history-hint">Сохраняются последние {{ maxEntries }} результатов в браузере.</p>
    </section>
    <p v-else>Здесь появятся последние {{ maxEntries }} результатов генерации и заполнения.</p>
  </div>
</template>
<script setup>
import { modes } from '../../utils/generationModes'
import { formatNodes } from '../../utils/ruPlural'
defineProps({
  history: { type: Array, required: true },
  maxEntries: { type: Number, required: true },
})
defineEmits(['restore', 'remove', 'clear-history'])

const TYPE_LABELS = {
  generate: 'Генерация',
  fill: 'Заполнение',
}

function typeLabel({ type, mode }) {
  const label = type === 'generate' && modes.find(item => item.value === mode)?.label
  if (label) return `Генерация · ${label}`
  return TYPE_LABELS[type] || type
}

function formatTimestamp(ts) {
  return new Date(ts).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

</script>
<style scoped>
.history-section { overflow-wrap: anywhere; }
.history-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.history-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.btn-link {
  padding: 0;
  border: none;
  background: none;
  font-size: 13px;
  color: var(--text-muted);
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.btn-link:hover {
  color: var(--text);
}

.history-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
  background: color-mix(in srgb, var(--surface) 50%, transparent);
}

.history-item-main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.history-type {
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.history-type--generate {
  color: var(--accent);
}

.history-type--fill {
  color: var(--success);
}

.history-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}

.history-root {
  font-family: var(--font-mono);
}

.history-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.btn-sm {
  padding: 4px 8px;
  font-size: 13px;
}

.btn-icon {
  min-width: 24px;
  padding: 4px 6px;
  line-height: 1;
}

.history-item-main small,
.history-hint {
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-muted);
}

.history-hint { margin: 8px 0 0; }
</style>

