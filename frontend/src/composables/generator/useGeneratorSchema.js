import { ref, watch } from 'vue'
import { listElements, getElementTree, clearElementTreeCache } from '../../api/dtd'
import { schemaFileName, normalizeDtdUploadResult, collectElementsFromSchemas } from '../../utils/dtdSchema'
import { collectDtdElementPaths } from '../../utils/mappingUtils'
import { loadRepeatablePaths } from '../../utils/repeatablePaths'

export function useSharedGeneratorSchema() {
  const schemaId = ref('')
  const dtdMeta = ref({
    fileName: '',
    elementCount: 0,
    importSource: '',
    updatedAt: '',
    sourceType: '',
    resolvedVersion: '',
  })
  const elements = ref([])
  const elementAttributes = ref({})
  const elementDocs = ref({})
  const elementAttributeDocs = ref({})
  const schemaRevision = ref(0)
  let uploadSequence = 0

  async function applyDtdUpload(result) {
    const sequence = ++uploadSequence
    const primary = normalizeDtdUploadResult(result)
    const allSchemas = primary.schemas?.length ? primary.schemas : [primary]
    clearElementTreeCache(primary.schema_id)
    dtdMeta.value = {
      fileName: schemaFileName(primary),
      elementCount: collectElementsFromSchemas(allSchemas).length,
      schemaCount: allSchemas.length,
      importSource: primary.import_source || '',
      updatedAt: primary.updated_at || '',
      sourceType: primary.source_type || '',
      resolvedVersion: primary.resolved_version || '',
    }
    elements.value = collectElementsFromSchemas(allSchemas)
    elementAttributes.value = {}
    elementDocs.value = {}
    elementAttributeDocs.value = {}
    schemaRevision.value++
    schemaId.value = primary.schema_id
    try {
      const summaries = await listElements(primary.schema_id)
      if (sequence !== uploadSequence) return
      elementAttributes.value = Object.fromEntries(summaries.map((s) => [s.name, s.attributes]))
      elementDocs.value = Object.fromEntries(summaries.filter((s) => s.doc).map((s) => [s.name, s.doc]))
      elementAttributeDocs.value = Object.fromEntries(
        summaries.filter((s) => s.attribute_docs && Object.keys(s.attribute_docs).length)
          .map((s) => [s.name, s.attribute_docs]),
      )
    } catch {
      // Generation can still use the schema without documentation.
    }
  }

  return { schemaId, schemaRevision, dtdMeta, elements, elementAttributes, elementDocs, elementAttributeDocs, applyDtdUpload }
}

export function useGeneratorSchema({ schemaId, schemaRevision }, initial = {}) {
  const rootElement = ref(initial.rootElement ?? '')
  const mode = ref(initial.mode ?? 'minimal')
  const repeatCount = ref(initial.repeatCount ?? 1)
  const repeatOverrides = ref(initial.repeatOverrides ?? {})
  const repeatablePaths = ref([])
  const customPaths = ref(initial.customPaths ?? [])
  const dtdElementPaths = ref([])
  let repeatableRequest
  let pathsRequest

  async function refreshRepeatablePaths() {
    repeatableRequest?.abort()
    if (!schemaId.value || !rootElement.value || mode.value === 'minimal') {
      repeatablePaths.value = []
      return
    }
    const request = new AbortController()
    repeatableRequest = request
    try {
      const paths = await loadRepeatablePaths(schemaId.value, rootElement.value, request.signal)
      if (request.signal.aborted) return
      repeatablePaths.value = paths
      const compatible = new Set(paths.map(item => item.path))
      const overrides = Object.entries(repeatOverrides.value)
      if (overrides.some(([path]) => !compatible.has(path))) {
        repeatOverrides.value = Object.fromEntries(overrides.filter(([path]) => compatible.has(path)))
      }
    } catch {
      if (!request.signal.aborted) repeatablePaths.value = []
    }
  }

  async function refreshDtdElementPaths() {
    pathsRequest?.abort()
    if (!schemaId.value || !rootElement.value) {
      dtdElementPaths.value = []
      return
    }
    const request = new AbortController()
    pathsRequest = request
    try {
      const data = await getElementTree(schemaId.value, rootElement.value, request.signal)
      if (request.signal.aborted) return
      dtdElementPaths.value = collectDtdElementPaths(
        rootElement.value,
        data.content_model,
      )
    } catch {
      if (!request.signal.aborted) dtdElementPaths.value = []
    }
  }

  watch([schemaId, schemaRevision, rootElement], () => {
    refreshDtdElementPaths()
  }, { immediate: true })

  watch(rootElement, () => {
    repeatOverrides.value = {}
    customPaths.value = []
  })

  watch([schemaId, schemaRevision, rootElement, mode], () => {
    refreshRepeatablePaths()
    if (mode.value === 'minimal') repeatOverrides.value = {}
  }, { immediate: true })

  return {
    rootElement,
    mode,
    repeatCount,
    repeatOverrides,
    repeatablePaths,
    customPaths,
    dtdElementPaths,
    disposeSchema() {
      repeatableRequest?.abort()
      pathsRequest?.abort()
    },
  }
}
