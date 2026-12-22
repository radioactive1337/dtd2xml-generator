<template>
  <div class="element-picker" ref="rootRef">
    <input
      ref="inputRef"
      type="text"
      :value="query"
      :aria-label="label || placeholder"
      :aria-invalid="!!(error || invalid)"
      :placeholder="placeholder"
      class="picker-input"
      :class="{ invalid }"
      autocomplete="off"
      role="combobox"
      :aria-expanded="isOpen"
      :aria-controls="isOpen ? listId : undefined"
      :aria-activedescendant="highlightedIndex >= 0 ? listId + '-' + highlightedIndex : undefined"
      :aria-describedby="error ? listId + '-error' : undefined"
      aria-autocomplete="list"
      @input="onInput"
      @focus="openDropdown"
      @blur="onBlur"
      @keydown="onKeydown"
    />
    <p v-if="error" :id="listId + '-error'" class="picker-error">{{ error }}</p>
    <DtdDocBlock
      v-else-if="showSelectedDoc && selectedDoc"
      :text="selectedDoc"
      :collapse-at="docCollapseAt"
      compact
    />
    <Teleport to="body">
      <div
        v-if="isOpen"
        ref="dropdownRef"
        class="picker-dropdown"
        :id="listId"
        role="listbox"
        :style="dropdownStyle"
        @mousedown.prevent="clearCloseTimer"
      >
        <p v-if="!displayed.matches.length" class="picker-empty">ничего не найдено</p>
        <ul v-else class="picker-list">
          <li
            v-for="(el, i) in displayed.matches"
            :key="el"
            class="picker-option"
            :class="{ highlighted: i === highlightedIndex }"
            :id="listId + '-' + i"
            role="option"
            :aria-selected="i === highlightedIndex"
            @mousedown.prevent="selectElement(el)"
          >
            <span class="picker-option-name">{{ el }}</span>
            <span v-if="docPreview(el)" class="picker-option-doc">{{ docPreview(el) }}</span>
          </li>
        </ul>
        <p class="picker-counter">{{ displayed.matches.length }} из {{ displayed.total }}</p>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onBeforeUnmount, onDeactivated, useId } from 'vue'
import { onClickOutside } from '@vueuse/core'
import { exactElement, filterElements, resolveElementName } from '../utils/elementFilter'
import { dtdDocPreview } from '../utils/dtdDoc'
import DtdDocBlock from './DtdDocBlock.vue'

const props = defineProps({
  strict: Boolean,
  label: String,
  modelValue: { type: String, default: '' },
  elements: { type: Array, default: () => [] },
  elementDocs: { type: Object, default: () => ({}) },
  showSelectedDoc: { type: Boolean, default: true },
  docCollapseAt: Number,
  placeholder: { type: String, default: '' },
  invalid: { type: Boolean, default: false },
  error: { type: String, default: '' },
})

const emit = defineEmits(['update:modelValue', 'confirm', 'search'])

const listId = useId()
const rootRef = ref(null)
const inputRef = ref(null)
const dropdownRef = ref(null)
const isOpen = ref(false)
const highlightedIndex = ref(-1)
const dropdownStyle = ref({})
let closeTimer = null

const query = ref(props.modelValue)
const displayed = computed(() => filterElements(props.elements, query.value))
watch(highlightedIndex, () => {
  dropdownRef.value?.querySelector('.highlighted')?.scrollIntoView({ block: 'nearest' })
}, { flush: 'post' })

const selectedDoc = computed(() => {
  const resolve = props.strict ? exactElement : resolveElementName
  const resolved = resolve(props.modelValue, props.elements)
  return resolved ? docFor(resolved) : ''
})

function docFor(name) {
  return props.elementDocs[name] || ''
}

function docPreview(name) {
  const doc = docFor(name)
  return doc ? dtdDocPreview(doc) : ''
}

watch(
  () => props.modelValue,
  (name) => {
    if (name || !props.strict || !isOpen.value) query.value = name
    highlightedIndex.value = -1
  },
)

onClickOutside(rootRef, closeDropdown, { ignore: [dropdownRef] })

function clearCloseTimer() {
  if (closeTimer) {
    clearTimeout(closeTimer)
    closeTimer = null
  }
}

function closeDropdown() {
  clearCloseTimer()
  isOpen.value = false
  highlightedIndex.value = -1
  removePositionListeners()
}

function updateDropdownPosition() {
  const input = inputRef.value
  if (!input) return
  const rect = (props.error ? rootRef.value : input).getBoundingClientRect()
  dropdownStyle.value = {
    top: `${rect.bottom + 4}px`,
    left: `${rect.left}px`,
    width: `${rect.width}px`,
  }
}

function onPositionChange() {
  if (isOpen.value) updateDropdownPosition()
}

function addPositionListeners() {
  window.addEventListener('scroll', onPositionChange, true)
  window.addEventListener('resize', onPositionChange)
}

function removePositionListeners() {
  window.removeEventListener('scroll', onPositionChange, true)
  window.removeEventListener('resize', onPositionChange)
}

watch(isOpen, async (open) => {
  if (open) {
    await nextTick()
    updateDropdownPosition()
    addPositionListeners()
  } else {
    removePositionListeners()
  }
})

onDeactivated(closeDropdown)

onBeforeUnmount(() => {
  clearCloseTimer()
  removePositionListeners()
})

function openDropdown() {
  clearCloseTimer()
  isOpen.value = true
}

function scheduleClose() {
  clearCloseTimer()
  closeTimer = setTimeout(() => {
    closeDropdown()
  }, 150)
}

function onBlur() {
  scheduleClose()
}

function onInput(event) {
  const value = event.target.value
  query.value = value
  emit('search', value)
  emit('update:modelValue', props.strict ? exactElement(value, props.elements) : value)
  clearCloseTimer()
  isOpen.value = true
  highlightedIndex.value = -1
  nextTick(updateDropdownPosition)
}

function confirmSelection(value) {
  clearCloseTimer()
  const resolved = props.strict ? exactElement(value, props.elements) : resolveElementName(value, props.elements)
  if (props.strict && !resolved) return
  query.value = resolved
  emit('search', resolved)
  emit('update:modelValue', resolved)
  emit('confirm', resolved)
  closeDropdown()
}

function selectElement(el) {
  confirmSelection(el)
}

function onKeydown(event) {
  if (!isOpen.value && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    isOpen.value = true
    event.preventDefault()
    return
  }

  if (event.key === 'Escape') {
    if (isOpen.value) {
      closeDropdown()
      event.preventDefault()
      event.stopPropagation()
    }
    return
  }

  if (event.key === 'Enter') {
    event.preventDefault()
    const count = displayed.value.matches.length
    if (isOpen.value && highlightedIndex.value >= 0 && highlightedIndex.value < count) {
      confirmSelection(displayed.value.matches[highlightedIndex.value])
    } else {
      const first = displayed.value.matches[0]
      confirmSelection(props.strict && query.value.trim() ? exactElement(query.value, props.elements) || first : query.value)
    }
    inputRef.value?.blur()
    return
  }

  const count = displayed.value.matches.length
  if (!count) return

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    highlightedIndex.value = highlightedIndex.value < count - 1 ? highlightedIndex.value + 1 : 0
    return
  }

  if (event.key === 'ArrowUp') {
    event.preventDefault()
    highlightedIndex.value = highlightedIndex.value > 0 ? highlightedIndex.value - 1 : count - 1
  }
}
</script>

<style scoped>
.element-picker {
  position: relative;
  width: 100%;
}

.picker-input {
  width: 100%;
}

.picker-input.invalid {
  border-color: var(--danger);
}

.picker-input.invalid:focus {
  border-color: var(--danger);
}

.picker-error {
  font-size: 12px;
  color: var(--danger);
  margin: 4px 0 0;
}

.picker-dropdown {
  position: fixed;
  z-index: 200;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 4px 16px color-mix(in srgb, var(--text) 15%, transparent);
  max-height: 240px;
  display: flex;
  flex-direction: column;
}

.picker-list {
  list-style: none;
  margin: 0;
  padding: 4px 0;
  overflow-y: auto;
  flex: 1;
  min-height: 0;
}

.picker-option {
  padding: 6px 12px;
  font-size: 13px;
  cursor: pointer;
  color: var(--text);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.picker-option-name {
  font-size: 13px;
}

.picker-option-doc {
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.picker-option.highlighted,
.picker-option:hover {
  background: var(--surface2);
}

.picker-empty {
  font-size: 12px;
  color: var(--text-muted);
  margin: 0;
  padding: 8px 12px;
}

.picker-counter {
  font-size: 12px;
  color: var(--text-muted);
  margin: 0;
  padding: 4px 12px;
  border-top: 1px solid var(--border);
  flex-shrink: 0;
}
</style>
