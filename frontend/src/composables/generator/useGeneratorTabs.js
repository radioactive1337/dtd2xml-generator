import { ref, computed, watch } from 'vue'
import { usesDbFill } from '../../utils/fillStrategies'
import { navigationIndex } from '../../utils/keyboard'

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
  initial = {},
}) {
  const activeTab = ref(TAB_ORDER.includes(initial.activeTab) ? initial.activeTab : readActiveTab())
  const autoValidateAfterFill = ref(initial.autoValidateAfterFill ?? readBoolPreference(AUTO_VALIDATE_KEY, true))
  const preserveFilled = ref(initial.preserveFilled ?? readBoolPreference(PRESERVE_FILLED_KEY, true))
  let hybridTabSwitched = usesDbFill(fillStrategy.value)

  watch(fillStrategy, (val) => {
    if (usesDbFill(val) && !hybridTabSwitched) {
      activeTab.value = 'data'
      hybridTabSwitched = true
    }
  })

  const strategyChosen = ref(false)
  function selectStrategy(strategy) {
    strategyChosen.value = !!strategy
    fillStrategy.value = strategy || 'ai'
  }

  const showDataBadge = computed(() => {
    if (hasMappingBlockers.value) return true
    if (strategyChosen.value && hasLlmBlocker.value) return true
    if (isHybridStrategy.value && !sqlMappings.value.length) return true
    return false
  })

  const dataTabBadgeLabel = computed(() => {
    if (hasMappingBlockers.value) return 'Ошибки в SQL-маппингах'
    if (strategyChosen.value && hasLlmBlocker.value) return 'Не выбрана модель ИИ'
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
    const next = navigationIndex(event.key, index, group.length)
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
    strategyChosen,
    selectStrategy,
    showDataBadge,
    dataTabBadgeLabel,
    resultsTabBadge,
    resultsTabBadgeLabel,
    onTabKeydown,
    resetHybridTabSwitch,
    focusStructureTab,
  }
}
