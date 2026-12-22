<template>
  <div v-if="showFooter" class="left-sticky-footer">
    <div v-if="activeTab === 'compare'" class="action-stack">
      <p v-if="compareBlock" id="compare-block" role="status">{{ compareBlock }}</p>
      <button class="btn-primary action-primary" :disabled="!xmlText.trim() || comparing || !!compareBlock"
              :aria-describedby="compareBlock ? 'compare-block' : undefined"
              :title="compareBlock || (!xmlText.trim() ? 'Добавьте XML для сравнения' : '')" @click="$emit('compare')">
        {{ comparing ? 'Сравниваем…' : 'Сравнить с эталонами' }}
      </button>
    </div>
    <div v-else-if="activeTab === 'structure'" class="action-stack">
      <button class="btn-primary action-primary" :disabled="!canGenerate || generating || filling" :title="!canGenerate ? 'Выберите корневой элемент из DTD' : ''" @click="$emit('generate')">
        {{ generating ? 'Генерация…' : 'Сгенерировать XML' }}
      </button>
    </div>
    <div v-else-if="activeTab === 'data'" class="action-stack">
      <button
        class="btn-primary action-primary"
        :disabled="!hasSchema || !xmlText.trim() || generating || filling || hasMappingBlockers"
        :title="!hasSchema ? 'Нужна DTD' : !xmlText.trim() ? 'Добавьте XML' : hasMappingBlockers ? 'Проверьте подключения и маппинги' : ''"
        @click="$emit('fill')"
      >
        {{ filling ? 'Заполнение…' : 'Заполнить данными' }}
      </button>
    </div>
    <div v-else-if="activeTab === 'results'" class="action-stack">
      <button class="btn-primary action-primary" :disabled="!canValidate || validating" :title="!canValidate ? 'Для проверки нужны XML и DTD' : ''" @click="$emit('validate')">
        {{ validating ? 'Проверка…' : 'Проверить по DTD' }}
      </button>
    </div>

    <div v-if="!generating && !filling && (buildInfo || filled)" class="next">
      <button v-if="activeTab === 'structure' && buildInfo" @click="$emit('navigate', 'data')">Перейти к данным →</button>
      <button v-if="activeTab === 'data' && filled" @click="$emit('navigate', 'results')">Перейти к проверке →</button>
      <button v-if="buildInfo?.warnings?.length && activeTab !== 'results'" class="warning" @click="$emit('navigate', 'results')">
        {{ formatWarnings(buildInfo.warnings.length) }}
      </button>
      <button v-if="fillWarnings.length && activeTab !== 'data'" class="warning" @click="$emit('navigate', 'data')">
        {{ formatWarnings(fillWarnings.length) }}
      </button>
    </div>

    <div v-if="filling" class="fill-progress" role="status" aria-live="polite">
      <div class="fill-progress-header">
        <span class="fill-spinner" aria-hidden="true" />
        <span class="fill-status">{{ fillStatusMessage }}</span>
        <span class="fill-elapsed">{{ fillElapsedLabel }}</span>
        <button
          type="button"
          class="btn-cancel-fill"
          title="Отменить заполнение"
          @click="$emit('cancel-fill')"
        >
          Отменить
        </button>
      </div>
      <div class="fill-progress-bar" aria-hidden="true">
        <div class="fill-progress-fill" :style="{ width: fillPercent + '%' }" />
      </div>
    </div>

    <p v-if="error" class="error-msg">{{ error }}</p>
  </div>
</template>

<script setup>
import { formatWarnings } from '../../utils/ruPlural'
import { computed } from 'vue'

const props = defineProps({
  comparing: Boolean,
  compareBlock: String,
  hasSchema: Boolean,
  buildInfo: Object,
  filled: Boolean,
  fillWarnings: Array,
  activeTab: { type: String, default: 'structure' },
  canGenerate: { type: Boolean, default: false },
  generating: { type: Boolean, default: false },
  xmlText: { type: String, default: '' },
  filling: { type: Boolean, default: false },
  hasMappingBlockers: { type: Boolean, default: false },
  canValidate: { type: Boolean, default: false },
  validating: { type: Boolean, default: false },
  fillStatusMessage: { type: String, default: '' },
  fillPercent: { type: Number, default: 0 },
  fillElapsedLabel: { type: String, default: '' },
  error: { type: String, default: '' },
})

defineEmits(['compare', 'navigate', 'generate', 'fill', 'validate', 'cancel-fill'])

const ACTION_TABS = new Set(['structure', 'data', 'results', 'compare'])

const showFooter = computed(() =>
  ACTION_TABS.has(props.activeTab) || props.filling || Boolean(props.error),
)
</script>

<style scoped>
.left-sticky-footer {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px;
  max-height: 45%;
  overflow: auto;
  border-top: 1px solid var(--border);
}

.next { display: flex; justify-content: space-between; flex-wrap: wrap; }
.next:empty { display: none; }
.next button { color: var(--accent); background: transparent; padding: 0; font-size: 12px; }
.next .warning { color: var(--warning); }
.action-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.action-primary {
  width: 100%;
}

.fill-progress {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--border));
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}

.fill-progress-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.fill-spinner {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  border: 2px solid color-mix(in srgb, var(--accent) 20%, var(--border));
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: fill-spin 0.75s linear infinite;
}

@keyframes fill-spin {
  to { transform: rotate(360deg); }
}

.fill-status {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--text);
}

.fill-elapsed {
  flex-shrink: 0;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}

.btn-cancel-fill {
  flex-shrink: 0;
  padding: 2px 10px;
  font-size: 12px;
  border: 1px solid color-mix(in srgb, var(--danger) 45%, var(--border));
  border-radius: 4px;
  background: transparent;
  color: var(--danger);
  cursor: pointer;
}

.btn-cancel-fill:hover {
  background: color-mix(in srgb, var(--danger) 10%, transparent);
}

.fill-progress-bar {
  height: 4px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 15%, var(--border));
  overflow: hidden;
}

.fill-progress-fill {
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
  transition: width 0.35s ease;
}

.error-msg {
  font-size: 12px;
  color: var(--danger);
  margin: 0;
}
</style>
