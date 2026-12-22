<template>
  <div class="tab-pane">
    <div class="field">
      <label for="strategy">Стратегия заполнения</label>
      <select id="strategy" :value="!llmAliases.length && !strategyChosen && fillStrategy === 'ai' ? '' : fillStrategy" @change="$emit('update:fillStrategy', $event.target.value)">
        <option v-if="!llmAliases.length" value="">По умолчанию (ИИ)</option>
        <option value="ai">ИИ</option>
        <option value="db_ai">БД + ИИ</option>
        <option value="git_ai">Git ИИ</option>
        <option value="git_ai_db">Git ИИ + БД</option>
      </select>
    </div>

    <div v-if="usesLlmStrategy && llmAliases.length" class="field">
      <label for="llm">Модель ИИ</label>
      <select
        id="llm" :value="llmAlias"
        @change="$emit('update:llmAlias', $event.target.value)"
      >
        <option v-if="!llmAlias" value="" disabled>Выберите модель</option>
        <option v-for="alias in llmAliases" :key="alias" :value="alias">
          {{ alias }}{{ alias === defaultLlmAlias ? ' (по умолчанию)' : '' }}
        </option>
      </select>
      <p class="llm-alias-hint">
        Используется для заполнения и автосопоставления полей в мастере маппинга.
      </p>
    </div>
    <p v-else-if="usesLlmStrategy && !llmAliases.length" class="llm-alias-hint"
       :class="{ 'llm-alias-hint--warn': strategyChosen }">
      <template v-if="strategyChosen">Заполнение недоступно. Модель ИИ не настроена. Её подключает администратор.</template>
      <template v-else>Для заполнения нужна модель ИИ. Её подключает администратор.</template>
    </p>

    <div class="fill-options">
      <label class="auto-validate-label">
        <input
          type="checkbox"
          :checked="preserveFilled"
          @change="$emit('update:preserveFilled', $event.target.checked)"
        />
        Не перезаписывать уже заполненные поля
      </label>
      <p class="fill-options-hint">
        Пустые и заглушки заполняются. Что уже стоит в XML — не трогается.
      </p>
      <label class="auto-validate-label">
        <input
          type="checkbox"
          :checked="autoValidateAfterFill"
          @change="$emit('update:autoValidateAfterFill', $event.target.checked)"
        />
        Проверять DTD после заполнения
      </label>
    </div>

    <div v-if="provenanceEntries.length" class="provenance-panel">
      <div class="overrides-header">
        <span class="overrides-title">Источник значений (Git)</span>
        <span class="provenance-count">{{ provenanceEntries.length }}</span>
      </div>
      <ul class="provenance-list">
        <li v-for="[path, source] in provenanceEntries" :key="path" class="provenance-item">
          <code class="provenance-path">{{ path }}</code>
          <span class="provenance-badge" :title="source">{{ formatProvenanceBadge(source) }}</span>
        </li>
      </ul>
    </div>

    <div v-if="fillWarnings.length" class="fill-warnings-panel">
      <div class="overrides-header">
        <span class="overrides-title">Предупреждения заполнения</span>
      </div>
      <ul class="fill-warnings-list">
        <li v-for="(warning, index) in fillWarnings" :key="index">
          <button
            v-if="warning?.line"
            type="button"
            class="fill-warning-link"
            @click="$emit('go-to-fill-warning', warning)"
          >
            {{ warning.message }}
          </button>
          <span v-else>{{ warning?.message ?? warning }}</span>
        </li>
      </ul>
    </div>

    <div v-if="isHybridStrategy" class="db-overrides-panel">
      <div class="overrides-header">
        <div class="overrides-header-top">
          <span class="overrides-title">Подстановка из БД</span>
          <div class="mapping-preset-actions">
            <input
              :value="mappingPresetName"
              placeholder="Имя пресета"
              class="preset-input"
              @input="$emit('update:mappingPresetName', $event.target.value)"
            />
            <button
              class="btn-secondary"
              :disabled="!mappingPresetName"
              @click="$emit('save-mapping-preset')"
            >
              Сохранить
            </button>
            <div ref="presetDropdownRef" class="preset-dropdown" @keydown.esc="presetDropdownOpen = false; presetDropdownRef.querySelector('button').focus()">
              <button
                type="button"
                class="preset-dropdown-trigger" :aria-expanded="presetDropdownOpen"
                @click.stop="presetDropdownOpen = !presetDropdownOpen"
              >
                {{ presetDropdownLabel }}
                <span class="preset-dropdown-chevron" :class="{ open: presetDropdownOpen }">▾</span>
              </button>
              <div v-if="presetDropdownOpen" class="preset-dropdown-menu" @click.stop>
                <p v-if="!mappingPresets.length" class="preset-dropdown-empty">
                  Нет сохранённых пресетов
                </p>
                <label
                  v-for="p in mappingPresets"
                  :key="p.name"
                  class="preset-dropdown-item"
                >
                  <input
                    type="checkbox"
                    :checked="selectedMappingPresetNames.includes(p.name)"
                    :value="p.name"
                    @change="onPresetCheckboxChange(p.name, $event.target.checked)"
                  />
                  <span class="preset-dropdown-item-label">
                    <span class="preset-dropdown-item-name">{{ p.name }}</span>
                    <span class="preset-meta">
                      {{ formatMappings(p.mapping_count) }}
                      <template v-if="p.shared_by_name"> · от {{ p.shared_by_name }}</template>
                    </span>
                  </span>
                  <button
                    class="btn-icon-action"
                    aria-label="Поделиться" title="Поделиться"
                    @click.prevent="openShareDialog(p.name)"
                  >
                    ↗
                  </button>
                  <button
                    class="btn-icon-remove"
                    aria-label="Удалить пресет" title="Удалить пресет"
                    @click.prevent="$emit('delete-mapping-preset', p.name)"
                  >
                    ×
                  </button>
                </label>
              </div>
            </div>
          </div>
        </div>
        <div v-if="selectedMappingPresetNames.length" class="selected-presets-chips">
          <span
            v-for="name in selectedMappingPresetNames"
            :key="name"
            class="preset-chip"
          >
            {{ name }}
            <button
              class="preset-chip-remove"
              aria-label="Убрать пресет" title="Убрать пресет"
              @click="$emit('remove-selected-preset', name)"
            >
              ×
            </button>
          </span>
        </div>
        <span class="overrides-hint">{{ dbStageHint }}</span>
      </div>

      <div v-for="(mapping, mi) in sqlMappings" :key="mi" class="mapping-card">
        <div class="mapping-header">
          <div class="mapping-header-left">
            <span class="mapping-title">Маппинг {{ mi + 1 }}</span>
            <span v-if="mapping._presetSource" class="mapping-preset-badge">{{ mapping._presetSource }}</span>
            <span
              v-if="mappingPreview[mi] && !mappingPreview[mi].loading && mappingPreview[mi].columns?.length"
              class="preview-badge"
              :class="mappingPreview[mi].row === null ? 'warn' : 'ok'"
            >
              {{ mappingPreview[mi].row === null ? '0 строк' : 'OK' }}
            </span>
          </div>
          <div class="mapping-header-right">
            <button class="btn-mapping-edit" @click="$emit('open-mapping-wizard', mi)">Изменить</button>
            <button class="btn-icon-remove" @click="$emit('remove-mapping', mi)" aria-label="Удалить маппинг" title="Удалить маппинг">×</button>
          </div>
        </div>

        <dl class="mapping-summary">
          <dt>Алиас БД</dt>
          <dd>{{ mapping.db_alias || '—' }}</dd>
          <dt>Целевой элемент</dt>
          <dd>{{ mapping.target_element || '—' }}</dd>
          <dt>Путь к элементу</dt>
          <dd>{{ mapping.target_path || '(все совпадающие теги)' }}</dd>
          <dt>SQL-запрос</dt>
          <dd class="mapping-summary-query">{{ mapping.query || '—' }}</dd>
          <dt>Поля</dt>
          <dd>
            <ul v-if="filledMappingFields(mapping).length" class="mapping-summary-fields">
              <li v-for="f in filledMappingFields(mapping)" :key="f.db_col + f.xml_attr">
                {{ f.db_col }} → {{ f.xml_attr }}
              </li>
            </ul>
            <span v-else>—</span>
          </dd>
        </dl>

        <ul v-if="mappingValidation[mi]?.errors?.length" class="mapping-errors">
          <li v-for="(err, i) in mappingValidation[mi].errors" :key="'e' + i">{{ err }}</li>
        </ul>
        <ul v-if="mappingValidation[mi]?.warnings?.length" class="mapping-warnings">
          <li v-for="(w, i) in mappingValidation[mi].warnings" :key="'w' + i">{{ w }}</li>
        </ul>
      </div>

      <div class="mapping-add-row">
        <button type="button" class="btn-add-mapping" @click="$emit('open-mapping-wizard')">+ Добавить маппинг</button>
      </div>
    </div>

    <ShareDocumentDialog
      :open="shareDialogOpen"
      dialog-title="Поделиться пресетом маппинга"
      item-label-prefix="Пресет"
      :document-label="sharePresetName"
      :submitting="shareDialogSubmitting"
      :error-message="shareDialogError"
      @close="closeShareDialog"
      @submit="handleShareSubmit"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { formatMappings } from '../../utils/ruPlural'
import { usesLlmFill, FILL_STRATEGIES } from '../../utils/fillStrategies'
import { shareMappingPreset } from '../../api/mappingPresets'
import { translateApiError } from '../../utils/apiErrors'
import ShareDocumentDialog from './ShareDocumentDialog.vue'

const props = defineProps({
  strategyChosen: Boolean,
  fillStrategy: { type: String, default: 'ai' },
  llmAlias: { type: String, default: '' },
  llmAliases: { type: Array, default: () => [] },
  defaultLlmAlias: { type: String, default: '' },
  autoValidateAfterFill: { type: Boolean, default: true },
  preserveFilled: { type: Boolean, default: true },
  isHybridStrategy: { type: Boolean, default: false },
  mappingPresetName: { type: String, default: '' },
  selectedMappingPresetNames: { type: Array, default: () => [] },
  mappingPresets: { type: Array, default: () => [] },
  presetDropdownLabel: { type: String, default: '' },
  sqlMappings: { type: Array, default: () => [] },
  mappingPreview: { type: Object, default: () => ({}) },
  mappingValidation: { type: Array, default: () => [] },
  fillProvenance: { type: Object, default: () => ({}) },
  fillWarnings: { type: Array, default: () => [] },
})

const usesLlmStrategy = computed(() => usesLlmFill(props.fillStrategy))

const dbStageHint = computed(() =>
  props.fillStrategy === FILL_STRATEGIES.GIT_AI_DB
    ? 'Сначала БД, затем Git ИИ, затем ИИ'
    : 'Сначала БД, затем ИИ',
)

const provenanceEntries = computed(() => Object.entries(props.fillProvenance || {}))

function formatProvenanceBadge(source) {
  if (!source) return 'git'
  if (source.startsWith('git-ai:')) return 'git-ai'
  if (source.startsWith('git:')) return 'git'
  return source
}

const emit = defineEmits([
  'update:fillStrategy',
  'update:llmAlias',
  'update:autoValidateAfterFill',
  'update:preserveFilled',
  'update:mappingPresetName',
  'update:selectedMappingPresetNames',
  'save-mapping-preset',
  'open-mapping-wizard',
  'remove-mapping',
  'delete-mapping-preset',
  'remove-selected-preset',
  'go-to-fill-warning',
])

const presetDropdownOpen = ref(false)
const presetDropdownRef = ref(null)
const shareDialogOpen = ref(false)
const sharePresetName = ref('')
const shareDialogSubmitting = ref(false)
const shareDialogError = ref('')

function openShareDialog(name) {
  sharePresetName.value = name
  shareDialogError.value = ''
  shareDialogOpen.value = true
  presetDropdownOpen.value = false
}

function closeShareDialog() {
  if (shareDialogSubmitting.value) return
  shareDialogOpen.value = false
  shareDialogError.value = ''
}

async function handleShareSubmit({ recipientUsername, message }) {
  shareDialogSubmitting.value = true
  shareDialogError.value = ''
  try {
    await shareMappingPreset({
      recipientUsername,
      sourcePresetName: sharePresetName.value,
      message,
    })
    shareDialogOpen.value = false
  } catch (err) {
    const detail = err?.response?.data?.detail
    if (detail && typeof detail === 'object') {
      shareDialogError.value = translateApiError(detail.message || 'Пользователь не найден')
    } else {
      shareDialogError.value = translateApiError(detail || err?.message || String(err))
    }
  } finally {
    shareDialogSubmitting.value = false
  }
}

function filledMappingFields(mapping) {
  return (mapping.fields || []).filter((f) => f.db_col && f.xml_attr)
}

function onPresetCheckboxChange(name, checked) {
  const current = [...(props.selectedMappingPresetNames || [])]
  if (checked && !current.includes(name)) {
    emit('update:selectedMappingPresetNames', [...current, name])
  } else if (!checked) {
    emit('update:selectedMappingPresetNames', current.filter((n) => n !== name))
  }
}

function onPresetDropdownOutsideClick(event) {
  if (!presetDropdownOpen.value || !presetDropdownRef.value) return
  if (!presetDropdownRef.value.contains(event.target)) {
    presetDropdownOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('click', onPresetDropdownOutsideClick)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onPresetDropdownOutsideClick)
})
</script>

<style scoped>
.tab-pane {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.llm-alias-hint {
  font-size: 12px;
  color: var(--text-muted);
  margin: 0;
}

.llm-alias-hint--warn {
  color: var(--warning);
}

.fill-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.fill-options-hint {
  margin: -2px 0 4px 20px;
  font-size: 12px;
  color: var(--text-muted);
}

.auto-validate-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: fit-content;
  margin-bottom: 0;
  font-size: 13px;
  color: var(--text-muted);
  cursor: pointer;
}

.auto-validate-label input[type="checkbox"] {
  width: 14px;
  height: 14px;
  min-width: 14px;
  padding: 0;
  margin: 0;
  flex-shrink: 0;
  accent-color: var(--accent);
}

.provenance-panel,
.fill-warnings-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--border) 15%, transparent);
}

.provenance-count {
  font-size: 12px;
  color: var(--text-muted);
}

.provenance-list,
.fill-warnings-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 160px;
  overflow: auto;
}

.provenance-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.provenance-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}

.provenance-badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 15%, transparent);
}

.fill-warnings-list li {
  font-size: 12px;
  color: var(--warning);
}

.fill-warning-link {
  display: inline;
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.fill-warning-link:hover {
  opacity: 0.85;
}

.db-overrides-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 12px;
  background: color-mix(in srgb, var(--border) 20%, transparent);
}

.overrides-header {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 2px;
}

.overrides-header-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.mapping-preset-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

@container (max-width: 520px) {
  .mapping-preset-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .mapping-preset-actions .preset-input,
  .mapping-preset-actions .preset-dropdown-trigger {
    width: 100%;
    min-width: 0;
  }

  .overrides-header-top {
    flex-direction: column;
    align-items: stretch;
  }
}

.preset-input {
  width: 130px;
}

.preset-dropdown {
  position: relative;
}

.preset-dropdown-trigger {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 150px;
  padding: 6px 10px;
  font-size: 13px;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
}

.preset-dropdown-trigger:hover {
  border-color: color-mix(in srgb, var(--border) 60%, var(--text));
}

.preset-dropdown-chevron {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-muted);
  transition: transform 0.15s;
}

.preset-dropdown-chevron.open {
  transform: rotate(180deg);
}

.preset-dropdown-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 20;
  width: 260px;
  max-height: 220px;
  overflow-x: hidden;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 4px 12px color-mix(in srgb, var(--text) 12%, transparent);
}

.preset-dropdown-empty {
  font-size: 12px;
  color: var(--text-muted);
  padding: 6px 8px;
  margin: 0;
}

.preset-dropdown-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  margin-bottom: 0;
  font-size: 12px;
  color: var(--text);
  cursor: pointer;
  padding: 6px 8px;
  border-radius: 4px;
}

.preset-dropdown-item:hover {
  background: color-mix(in srgb, var(--border) 30%, transparent);
}

.preset-dropdown-item input[type="checkbox"] {
  width: 14px;
  height: 14px;
  min-width: 14px;
  padding: 0;
  margin: 0;
  flex: 0 0 14px;
  accent-color: var(--accent);
}

.preset-dropdown-item-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.preset-dropdown-item-name {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.3;
}

.preset-dropdown-item .btn-icon-action,
.preset-dropdown-item .btn-icon-remove {
  flex: 0 0 auto;
  padding: 0 4px;
  font-size: 14px;
  line-height: 1.2;
}

.preset-dropdown-item .btn-icon-action {
  background: none;
  border: 1px solid transparent;
  border-radius: 4px;
  color: var(--text-muted);
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s;
}

.preset-dropdown-item .btn-icon-action:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.preset-meta {
  font-size: 12px;
  color: var(--text-muted);
}

.selected-presets-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.preset-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--text-muted);
  background: color-mix(in srgb, var(--border) 35%, transparent);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 2px 8px;
}

.preset-chip-remove {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 13px;
  line-height: 1;
  padding: 0;
}

.preset-chip-remove:hover {
  color: var(--danger);
}

.overrides-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}

.overrides-hint {
  font-size: 12px;
  color: var(--text-muted);
}

.mapping-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border: 1px solid var(--border);
  border-radius: 5px;
  padding: 10px;
  background: color-mix(in srgb, var(--border) 10%, transparent);
}

.mapping-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.mapping-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.mapping-header-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.mapping-preset-badge {
  font-size: 12px;
  font-weight: 500;
  text-transform: none;
  letter-spacing: 0;
  color: var(--text-muted);
  background: color-mix(in srgb, var(--border) 40%, transparent);
  border-radius: 3px;
  padding: 1px 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 120px;
}

.btn-mapping-edit {
  background: none;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 12px;
  padding: 2px 8px;
  transition: color 0.15s, border-color 0.15s;
}

.btn-mapping-edit:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.mapping-summary {
  display: grid;
  grid-template-columns: 100px 1fr;
  gap: 4px 12px;
  font-size: 12px;
  margin: 0;
}

.mapping-summary dt {
  color: var(--text-muted);
  font-weight: 500;
}

.mapping-summary dd {
  margin: 0;
  word-break: break-word;
}

.mapping-summary-query {
  font-family: var(--font-mono);
  font-size: 12px;
  white-space: pre-wrap;
}

.mapping-summary-fields {
  margin: 0;
  padding-left: 16px;
}

.mapping-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.btn-icon-remove {
  background: none;
  border: 1px solid transparent;
  border-radius: 4px;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
  padding: 1px 5px;
  transition: color 0.15s, border-color 0.15s;
  flex-shrink: 0;
}

.btn-icon-remove:hover {
  color: var(--danger);
  border-color: var(--danger);
}

.btn-add-mapping {
  background: none;
  border: 1px dashed var(--border);
  border-radius: 4px;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 12px;
  padding: 5px 10px;
  transition: color 0.15s, border-color 0.15s;
  align-self: flex-start;
}

.btn-add-mapping:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.mapping-add-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.preview-badge {
  font-size: 12px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: var(--radius);
}

.preview-badge.ok {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 15%, transparent);
}

.preview-badge.warn {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 15%, transparent);
}

.mapping-errors {
  font-size: 12px;
  color: var(--danger);
  margin: 0;
  padding-left: 18px;
}

.mapping-warnings {
  font-size: 12px;
  color: var(--warning);
  margin: 0;
  padding-left: 18px;
}
</style>
