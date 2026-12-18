import { ref, computed, watch, nextTick } from 'vue'
import { fetchQueryPreview } from '../../api/db'
import {
  listMappingPresets,
  saveMappingPreset as apiSaveMappingPreset,
  loadMappingPreset as apiLoadMappingPreset,
  deleteMappingPreset as apiDeleteMappingPreset,
} from '../../api/mappingPresets'
import { getMappingValidationIssues } from '../../utils/mappingUtils'
import { usesLlmFill } from '../../utils/fillStrategies'

export function useSharedGeneratorMapping() {
  const mappingPresets = ref([])
  let sequence = 0
  async function refreshMappingPresets() {
    const request = ++sequence
    const presets = await listMappingPresets().catch(() => [])
    if (request === sequence) mappingPresets.value = presets
  }
  return { dbAliases: ref([]), llmAliases: ref([]), defaultLlmAlias: ref(''), mappingPresets, refreshMappingPresets }
}

export function useGeneratorMapping({
  schemaId, schemaRevision, documentRevision, elements, isHybridStrategy, fillStrategy, connections, initial = {},
}) {
  const { llmAliases, defaultLlmAlias, mappingPresets, refreshMappingPresets } = connections
  const llmAlias = ref(initial.llmAlias ?? (defaultLlmAlias.value || llmAliases.value[0] || ''))
  const mappingPresetName = ref(initial.mappingPresetName ?? '')
  const selectedMappingPresetNames = ref(initial.selectedMappingPresetNames ?? [])
  const wizardOpen = ref(false)
  const wizardEditIndex = ref(null)
  const mappingPreview = ref({})
  const suppressPresetMappingSync = ref(false)
  const sqlMappings = ref(initial.sqlMappings ?? [])

  let columnsFetchTimer = null
  let disposed = false
  let previewEpoch = 0
  const previewRequests = new Map()

  const usesLlmStrategy = computed(() => usesLlmFill(fillStrategy.value))

  const hasLlmBlocker = computed(
    () => usesLlmStrategy.value && !llmAlias.value,
  )

  const wizardInitialMapping = computed(() =>
    wizardEditIndex.value !== null ? sqlMappings.value[wizardEditIndex.value] : null,
  )

  const presetDropdownLabel = computed(() => {
    const count = selectedMappingPresetNames.value.length
    if (count) return `Выбрано пресетов: ${count}`
    const total = mappingPresets.value.length
    if (total) return `Загрузить пресеты (${total})`
    return 'Загрузить пресеты…'
  })

  const mappingValidation = computed(() =>
    sqlMappings.value.map((mapping, mi) =>
      getMappingValidationIssues(mapping, {
        elements: elements.value,
        preview: mappingPreview.value[mi],
      }),
    ),
  )

  const hasMappingBlockers = computed(() => {
    if (!isHybridStrategy.value) return false
    return sqlMappings.value.some((mapping, mi) => {
      if (!mapping.query?.trim() || !mapping.target_element?.trim()) return false
      return mappingValidation.value[mi]?.errors?.length > 0
    })
  })

  function openMappingWizard(mi = null) {
    wizardEditIndex.value = mi
    wizardOpen.value = true
  }

  function onWizardClose() {
    wizardOpen.value = false
    wizardEditIndex.value = null
  }

  function removeMapping(idx) {
    const mapping = sqlMappings.value[idx]
    const presetSource = mapping?._presetSource

    sqlMappings.value.splice(idx, 1)

    if (!presetSource || !selectedMappingPresetNames.value.includes(presetSource)) return

    suppressPresetMappingSync.value = true
    selectedMappingPresetNames.value = selectedMappingPresetNames.value.filter((n) => n !== presetSource)
    for (const m of sqlMappings.value) {
      if (m._presetSource === presetSource) m._presetSource = null
    }
    nextTick(() => {
      suppressPresetMappingSync.value = false
    })
  }

  function normalizeMappings(mappings, presetSource = null) {
    if (!mappings?.length) return []
    return mappings.map((m) => ({
      target_element: m.target_element || '',
      target_path: m.target_path || '',
      query: m.query || '',
      fields: m.fields?.length
        ? m.fields.map((f) => ({ db_col: f.db_col || '', xml_attr: f.xml_attr || '' }))
        : [{ db_col: '', xml_attr: '' }],
      db_alias: m.db_alias || '',
      _presetSource: presetSource,
    }))
  }

  async function saveMappingPreset() {
    if (!mappingPresetName.value) return
    const mappings = sqlMappings.value.map(({ _presetSource, ...m }) => m)
    await apiSaveMappingPreset({
      name: mappingPresetName.value,
      schema_id: schemaId.value,
      mappings,
    })
    await refreshMappingPresets()
    mappingPresetName.value = ''
  }

  async function addMappingsFromPreset(name) {
    const revision = schemaRevision.value
    const preset = await apiLoadMappingPreset(name)
    if (disposed || revision !== schemaRevision.value || !selectedMappingPresetNames.value.includes(name)) return
    const newMappings = normalizeMappings(preset.mappings, name)
    const startIdx = sqlMappings.value.length
    sqlMappings.value.push(...newMappings)
    for (let mi = startIdx; mi < sqlMappings.value.length; mi += 1) {
      await refreshMappingPreview(mi)
    }
  }

  function removeSelectedPreset(name) {
    selectedMappingPresetNames.value = selectedMappingPresetNames.value.filter((n) => n !== name)
  }

  async function deleteMappingPreset(name) {
    await apiDeleteMappingPreset(name)
    selectedMappingPresetNames.value = selectedMappingPresetNames.value.filter((n) => n !== name)
    sqlMappings.value = sqlMappings.value.filter((m) => m._presetSource !== name)
    await refreshMappingPresets()
  }

  async function refreshMappingPreview(mi) {
    const mapping = sqlMappings.value[mi]
    if (!mapping?.db_alias || !mapping?.query?.trim()) {
      const next = { ...mappingPreview.value }
      delete next[mi]
      mappingPreview.value = next
      return
    }
    const query = mapping.query.trim()
    const alias = mapping.db_alias
    const epoch = previewEpoch
    previewRequests.get(mi)?.abort()
    const controller = new AbortController()
    previewRequests.set(mi, controller)
    const current = () => !disposed && epoch === previewEpoch && previewRequests.get(mi) === controller &&
      sqlMappings.value[mi] === mapping && mapping.query?.trim() === query && mapping.db_alias === alias
    mappingPreview.value = {
      ...mappingPreview.value,
      [mi]: { loading: true, columns: [], row: undefined, error: '' },
    }
    try {
      const data = await fetchQueryPreview(alias, query, controller.signal)
      if (!current()) return
      mappingPreview.value = {
        ...mappingPreview.value,
        [mi]: {
          loading: false,
          columns: data.columns || [],
          row: data.row ?? null,
          error: '',
        },
      }
    } catch (e) {
      if (!current()) return
      mappingPreview.value = {
        ...mappingPreview.value,
        [mi]: {
          loading: false,
          columns: [],
          row: undefined,
          error: e.message || 'Ошибка запроса',
        },
      }
    } finally {
      if (previewRequests.get(mi) === controller) previewRequests.delete(mi)
    }
  }

  function onWizardFinish(mapping) {
    if (wizardEditIndex.value !== null) {
      const idx = wizardEditIndex.value
      sqlMappings.value[idx] = {
        ...mapping,
        _presetSource: sqlMappings.value[idx]._presetSource,
      }
    } else {
      sqlMappings.value.push(mapping)
    }
    onWizardClose()
  }

  function resetMappings() {
    selectedMappingPresetNames.value = []
    sqlMappings.value = []
    mappingPreview.value = {}
  }

  watch(
    sqlMappings,
    () => {
      clearPreviews()
      columnsFetchTimer = setTimeout(() => {
        sqlMappings.value.forEach((m, mi) => {
          if (m.db_alias && m.query?.trim()) refreshMappingPreview(mi)
        })
      }, 600)
    },
    { deep: true, flush: 'sync' },
  )

  watch([schemaRevision, documentRevision], clearPreviews, { flush: 'sync' })

  watch(isHybridStrategy, (enabled) => {
    if (enabled) refreshMappingPresets()
  })

  watch(selectedMappingPresetNames, async (newNames, oldNames) => {
    if (suppressPresetMappingSync.value) return

    const prev = oldNames || []
    const added = newNames.filter((n) => !prev.includes(n))
    const removed = prev.filter((n) => !newNames.includes(n))

    if (!newNames.length && removed.length) {
      sqlMappings.value = []
      return
    }

    if (removed.length) {
      sqlMappings.value = sqlMappings.value.filter((m) => !removed.includes(m._presetSource))
    }

    for (const name of added) {
      await addMappingsFromPreset(name).catch(() => {})
    }
  })

  function dispose() {
    disposed = true
    clearPreviews()
  }

  function clearPreviews() {
    clearTimeout(columnsFetchTimer)
    previewEpoch++
    for (const controller of previewRequests.values()) controller.abort()
    previewRequests.clear()
    mappingPreview.value = {}
  }

  return {
    llmAlias,
    mappingPresetName,
    selectedMappingPresetNames,
    wizardOpen,
    wizardInitialMapping,
    mappingPreview,
    sqlMappings,
    presetDropdownLabel,
    mappingValidation,
    hasMappingBlockers,
    hasLlmBlocker,
    usesLlmStrategy,
    openMappingWizard,
    onWizardClose,
    removeMapping,
    saveMappingPreset,
    removeSelectedPreset,
    deleteMappingPreset,
    onWizardFinish,
    resetMappings,
    dispose,
  }
}
