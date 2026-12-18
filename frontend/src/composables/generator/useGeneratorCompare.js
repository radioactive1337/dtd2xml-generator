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

export function useGeneratorCompare({ schemaId, documentRevision, getEditorXmlText, xmlEditorRef, llmAlias, elementDocs }) {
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
  watch([schemaId, documentRevision], clearReport, { flush: 'sync' })

  function resetAiState() {
    aiExplanation.value = ''
    aiError.value = ''
    aiLoading.value = false
  }

  function clearReport() {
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
    compareError.value = ''
    resetAiState()
    try {
      const result = await analyzeStructure(xmlText)
      if (request === seq) report.value = result
    } catch (e) {
      if (request !== seq) return
      compareError.value = translateApiError(e.message || String(e))
      report.value = null
    } finally {
      if (request === seq) comparing.value = false
    }
  }

  async function runExplain() {
    if (!report.value || !hasUniquePaths.value) return

    const seq = ++explanation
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
      })
      if (seq === explanation) aiExplanation.value = result.explanation || ''
    } catch (e) {
      if (seq === explanation) aiError.value = translateApiError(e.message || String(e))
    } finally {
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
