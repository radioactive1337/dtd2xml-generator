import { ref, computed, watch } from 'vue'
import { analyzeStructure, explainStructure } from '../../api/xmlCompare'
import { translateApiError } from '../../utils/apiErrors'

function buildDtdDocs(uniquePaths, elementDocs) {
  const docs = {}
  const docsMap = elementDocs?.value ?? elementDocs ?? {}
  for (const path of uniquePaths) {
    const name = path.split('/').pop()
    if (docsMap[name]) {
      docs[path] = docsMap[name]
    }
  }
  return docs
}

export function useGeneratorCompare({ schemaId, schemaRevision = schemaId, documentRevision, getEditorXmlText, xmlEditorRef, llmAlias, elementDocs }) {
  const report = ref(null)
  const comparing = ref(false)
  const compareError = ref('')

  const aiExplanation = ref('')
  const aiLoading = ref(false)
  const aiError = ref('')

  const uniqueRanges = computed(() => report.value?.highlight_targets || [])
  const hasUniquePaths = computed(() => (report.value?.unique_paths?.length || 0) > 0)

  let request = 0
  let explanation = 0
  let compareController = null
  let explainController = null
  watch([schemaId, schemaRevision, documentRevision], clearReport, { flush: 'sync' })
  if (llmAlias) watch(llmAlias, () => { explanation++; resetAiState() }, { flush: 'sync' })

  function resetAiState() {
    explainController?.abort()
    aiExplanation.value = ''
    aiError.value = ''
    aiLoading.value = false
  }

  function clearReport() {
    compareController?.abort()
    request++
    explanation++
    comparing.value = false
    report.value = null
    compareError.value = ''
    resetAiState()
    xmlEditorRef.value?.clearUniqueDecorations?.()
  }

  async function runCompare() {
    clearReport()
    const seq = request
    const xmlText = getEditorXmlText()
    if (!xmlText?.trim()) {
      compareError.value = 'Редактор XML пуст — нечего сравнивать.'
      report.value = null
      return
    }

    comparing.value = true
    const controller = new AbortController()
    compareController = controller
    compareError.value = ''
    resetAiState()
    try {
      const result = await analyzeStructure(xmlText, controller.signal)
      if (request === seq) report.value = result
    } catch (e) {
      if (request !== seq) return
      const detail = e.response?.data?.detail
      compareError.value = translateApiError(typeof detail === 'string' ? detail : e.message || String(e))
    } finally {
      if (compareController === controller) compareController = null
      if (request === seq) comparing.value = false
    }
  }

  async function runExplain() {
    if (!report.value || !hasUniquePaths.value) return

    const seq = ++explanation
    explainController?.abort()
    const controller = new AbortController()
    explainController = controller
    aiLoading.value = true
    aiError.value = ''
    aiExplanation.value = ''
    try {
      const result = await explainStructure({
        rootElement: report.value.root_element,
        uniquePaths: report.value.unique_paths,
        closest: report.value.closest || null,
        closestPaths: report.value.closest_paths || [],
        snippets: report.value.snippets || [],
        dtdDocs: buildDtdDocs(report.value.unique_paths, elementDocs),
        llmAlias: llmAlias?.value || '',
      }, controller.signal)
      if (seq === explanation) aiExplanation.value = result.explanation || ''
    } catch (e) {
      if (seq === explanation) aiError.value = translateApiError(e.message || String(e))
    } finally {
      if (explainController === controller) explainController = null
      if (seq === explanation) aiLoading.value = false
    }
  }

  function goToPath(range) {
    if (!range?.start_line) return
    xmlEditorRef.value?.goToPosition(range.start_line, 1)
  }

  return {
    compareReport: report,
    comparing,
    compareError,
    uniqueRanges,
    hasUniquePaths,
    aiExplanation,
    aiLoading,
    aiError,
    runCompare,
    runExplain,
    goToComparePath: goToPath,
    clearCompareReport: clearReport,
  }
}
