import { computed, ref } from 'vue'
import { expect, it } from 'vitest'
import { usesLlmFill } from '../../utils/fillStrategies'
import { useGeneratorTabs } from './useGeneratorTabs'

it('separates automatic strategy defaults from a per-document model warning', () => {
  const model = ref('')
  const errors = ref(false)
  function documentTabs() {
    const fillStrategy = ref('ai')
    const hasLlmBlocker = computed(() => usesLlmFill(fillStrategy.value) && !model.value)
    return { ...useGeneratorTabs({
      hasMappingBlockers: errors, hasLlmBlocker, fillStrategy,
      isHybridStrategy: ref(false), sqlMappings: ref([]),
    }), hasLlmBlocker, fillStrategy }
  }
  const a = documentTabs()
  a.activeTab.value = 'data'
  a.fillStrategy.value = 'git_ai'
  expect(a.hasLlmBlocker.value).toBe(true)
  expect(a.showDataBadge.value).toBe(false)
  a.selectStrategy('ai')
  expect(a.dataTabBadgeLabel.value).toContain('модель')
  expect(documentTabs().showDataBadge.value).toBe(false)
  model.value = 'demo'
  expect(a.showDataBadge.value).toBe(false)
  model.value = ''
  a.selectStrategy('non-ai-test')
  expect(a.showDataBadge.value).toBe(false)
  a.selectStrategy('')
  expect(a.hasLlmBlocker.value).toBe(true)
  expect(a.showDataBadge.value).toBe(false)
  errors.value = true
  expect(a.dataTabBadgeLabel.value).toContain('SQL')
})
