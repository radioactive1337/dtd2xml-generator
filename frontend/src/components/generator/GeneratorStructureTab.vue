<template>
  <div class="tab-pane structure-tab">
    <div class="field">
      <label>Корневой элемент</label>
      <ElementPicker
        strict
        :doc-collapse-at="120"
        label="Корневой элемент"
        :key="schemaId"
        :error="rootQuery && !rootElement ? 'Выберите точное имя из DTD или подтвердите вариант клавишей Enter' : ''"
        :invalid="!!rootQuery && !rootElement"
        @search="rootQuery = $event"
        :model-value="rootElement"
        :elements="elements"
        :element-docs="elementDocs"
        placeholder="Введите имя или выберите из списка"
        @update:model-value="$emit('update:rootElement', $event)"
      />
    </div>

    <div class="field">
      <label>Режим сборки</label>
      <div class="mode-segment" role="radiogroup" v-tab-keys aria-label="Режим сборки" :aria-describedby="hintId">
        <button
          v-for="m in modes"
          :key="m.value"
          type="button"
          role="radio"
          class="mode-seg-btn"
          :class="{ 'mode-seg-btn--active': mode === m.value }"
          :aria-checked="mode === m.value"
          @click="$emit('update:mode', m.value)"
        >
          {{ m.label }}
        </button>
      </div>
      <p :id="hintId" class="mode-hint">{{ modeHint }}</p>
    </div>

    <RepeatOverridesPanel
      v-if="mode === 'maximal' || mode === 'custom'"
      :repeat-count="repeatCount"
      :repeat-overrides="repeatOverrides"
      :repeatable-paths="repeatablePaths"
      @update:repeat-count="$emit('update:repeatCount', $event)"
      @update:repeat-overrides="$emit('update:repeatOverrides', $event)"
    />

    <div v-if="mode === 'custom'" class="structure-tree-host">
      <div class="field tree-search-field">
        <label>Найти элемент</label>
        <ElementPicker
          v-model="treeSearchQuery"
          :elements="elements"
          :element-docs="elementDocs"
          placeholder="Введите имя или выберите из списка"
          @confirm="onTreeSearch"
        />
        <p v-if="treeSearchError" class="tree-search-error">{{ treeSearchError }}</p>
      </div>
      <DtdTreeView
        :tree="tree"
        :root-element="rootElement"
        :element-docs="elementDocs"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, ref, useId, watch } from 'vue'
import DtdTreeView from '../DtdTreeView.vue'
import ElementPicker from '../ElementPicker.vue'
import RepeatOverridesPanel from './RepeatOverridesPanel.vue'
import { resolveElementName } from '../../utils/elementFilter'

const props = defineProps({
  schemaId: { type: String, required: true },
  rootElement: { type: String, default: '' },
  elements: { type: Array, default: () => [] },
  elementDocs: { type: Object, default: () => ({}) },
  mode: { type: String, default: 'minimal' },
  repeatCount: { type: Number, default: 1 },
  repeatOverrides: { type: Object, default: () => ({}) },
  repeatablePaths: { type: Array, default: () => [] },
  tree: { type: Object, required: true },
})

defineEmits([
  'update:rootElement',
  'update:mode',
  'update:repeatCount',
  'update:repeatOverrides',
])

const modes = [
  { value: 'minimal', label: 'Минимальный', hint: 'В XML попадут только обязательные элементы.' },
  { value: 'maximal', label: 'Максимальный', hint: 'К обязательным элементам добавятся необязательные и повторяемые.' },
  { value: 'custom', label: 'Вручную', hint: 'Выберите в дереве ветки, которые нужно включить в XML.' },
]
const hintId = useId()
const modeHint = computed(() => modes.find(m => m.value === props.mode)?.hint)

const rootQuery = ref('')
watch(() => [props.schemaId, props.rootElement], ([, name], [oldSchema]) => {
  if (name || oldSchema !== props.schemaId) rootQuery.value = ''
})
const treeSearchQuery = ref('')
const treeSearchError = ref('')

watch(
  () => [props.schemaId, props.rootElement],
  () => {
    treeSearchQuery.value = ''
    treeSearchError.value = ''
  },
)

async function onTreeSearch(name) {
  treeSearchError.value = ''
  const target = resolveElementName(name, props.elements)
  if (!target) return

  const result = await props.tree.revealElement(target)
  if (!result?.ok) {
    treeSearchError.value = result?.error || 'Элемент не найден в дереве'
  }
}

</script>

<style scoped>
.tab-pane {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.structure-tab {
  min-height: 0;
  min-width: 0;
  flex: 1 0 auto;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex-shrink: 0;
}

.mode-hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.4;
}

.mode-segment {
  display: flex;
  width: 100%;
  align-items: stretch;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface2);
  overflow: hidden;
}

.mode-seg-btn {
  flex: 1;
  padding: 6px 3px;
  border: none;
  border-radius: 0;
  border-right: 1px solid var(--border);
  background: transparent;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-muted);
  cursor: pointer;
  transition: color 0.15s, background 0.15s;
}

.mode-seg-btn:last-child {
  border-right: none;
}

.mode-seg-btn:hover {
  color: var(--text);
  background: color-mix(in srgb, var(--accent) 6%, transparent);
}

.mode-seg-btn--active {
  color: var(--text);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 40%, var(--border));
}

.mode-seg-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
  z-index: 1;
}

.tree-search-field {
  flex-shrink: 0;
}

.tree-search-error {
  font-size: 12px;
  color: var(--danger);
  margin: 0;
}

.structure-tree-host {
  flex: 1 0 270px;
  min-height: 270px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.structure-tree-host :deep(.tree-view) {
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.structure-tree-host :deep(.scroller-wrap) {
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
}
</style>
