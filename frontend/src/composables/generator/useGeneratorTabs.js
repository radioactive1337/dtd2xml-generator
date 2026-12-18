import { ref, computed, watch } from 'vue'
import { usesDbFill } from '../../utils/fillStrategies'

const ACTIVE_TAB_KEY = 'xml-gen-left-tab'
const AUTO_VALIDATE_KEY = 'xml-gen-auto-validate'
const PRESERVE_FILLED_KEY = 'xml-gen-preserve-filled'
export const leftTabs = [
  { id: 'structure', label: 'Структура' },
  { id: 'data', label: 'Данные' },
  { id: 'results', label: 'Проверка' },
]
export const tools = [
  { id: 'library', label: 'Библиотека' },
  { id: 'compare', label: 'Сравнение' },
  { id: 'history', label: 'История' },
]
const TAB_ORDER = [...leftTabs, ...tools].map(tab => tab.id)

function readBoolPreference(key, defaultValue) {
  try {
    const stored = localStorage.getItem(key)
    if (stored === null) return defaultValue
    return stored === 'true'
  } catch {
    return defaultValue
  }
}

function writeBoolPreference(key, value) {
  try {
    localStorage.setItem(key, String(value))
  } catch {
    // ignore storage errors
  }
}

function readActiveTab() {
  try {
    const stored = localStorage.getItem(ACTIVE_TAB_KEY)
    if (TAB_ORDER.includes(stored)) return stored
  } catch {
    // ignore storage errors
  }
  return 'structure'
}

export function useGeneratorTabs({
  hasMappingBlockers,
  hasLlmBlocker,
  isHybridStrategy,
  sqlMappings,
  validationResult,
  buildInfo,
  xmlSyncHint,
  fillStrategy,
}) {
  const activeTab = ref(readActiveTab())
  const autoValidateAfterFill = ref(readBoolPreference(AUTO_VALIDATE_KEY, true))
  const preserveFilled = ref(readBoolPreference(PRESERVE_FILLED_KEY, true))
  let hybridTabSwitched = false

  watch(activeTab, (val) => {
    try {
      localStorage.setItem(ACTIVE_TAB_KEY, val)
    } catch {
      // ignore storage errors
    }
  })

  watch(autoValidateAfterFill, (val) => {
    writeBoolPreference(AUTO_VALIDATE_KEY, val)
  })

  watch(preserveFilled, (val) => {
    writeBoolPreference(PRESERVE_FILLED_KEY, val)
  })

  watch(fillStrategy, (val) => {
    if (usesDbFill(val) && !hybridTabSwitched) {
      activeTab.value = 'data'
      hybridTabSwitched = true
    }
  })

  const showDataBadge = computed(() => {
    if (hasMappingBlockers.value) return true
    if (hasLlmBlocker.value) return true
    if (isHybridStrategy.value && !sqlMappings.value.length) return true
    return false
  })

  const dataTabBadgeLabel = computed(() => {
    if (hasMappingBlockers.value) return 'Ошибки в SQL-маппингах'
    if (hasLlmBlocker.value) return 'Не выбрана модель ИИ'
    if (isHybridStrategy.value && !sqlMappings.value.length) return 'Нет SQL-маппингов для стратегии с БД'
    return ''
  })

  const resultsTabBadge = computed(() => {
    if (validationResult.value?.valid === false && validationResult.value?.errors?.length) return 'error'
    if (validationResult.value?.valid === true) return 'ok'
    if (xmlSyncHint.value) return 'error'
    if (buildInfo.value?.warnings?.length) return 'warn'
    return null
  })

  const resultsTabBadgeLabel = computed(() => {
    if (resultsTabBadge.value === 'error') return 'Есть ошибки'
    if (resultsTabBadge.value === 'warn') return 'Есть предупреждения'
    if (resultsTabBadge.value === 'ok') return 'Всё в порядке'
    return ''
  })

  function onTabKeydown(event, tabId) {
    const group = tools.some(t => t.id === tabId) ? tools : leftTabs
    const index = group.findIndex(t => t.id === tabId)
    const next = {
      ArrowLeft: (index + group.length - 1) % group.length,
      ArrowRight: (index + 1) % group.length,
      Home: 0, End: group.length - 1,
    }[event.key]
    if (next == null) return
    event.preventDefault()
    activeTab.value = group[next].id
    document.getElementById('left-tab-' + activeTab.value)?.focus()
  }

  function resetHybridTabSwitch() {
    hybridTabSwitched = false
  }

  function focusStructureTab() {
    activeTab.value = 'structure'
  }

  return {
    activeTab,
    autoValidateAfterFill,
    preserveFilled,
    showDataBadge,
    dataTabBadgeLabel,
    resultsTabBadge,
    resultsTabBadgeLabel,
    onTabKeydown,
    resetHybridTabSwitch,
    focusStructureTab,
  }
}
