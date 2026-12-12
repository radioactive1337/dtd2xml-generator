import { ref, computed, watch } from 'vue'
import { generateXml } from '../../api/generate'
import { fillXmlStream } from '../../api/fill'
import { validateXml } from '../../api/validate'
import { translateFillStep } from '../../utils/fillProgress'

export function useGeneratorActions({
  schemaId,
  rootElement,
  mode,
  repeatCount,
  repeatOverrides,
  customPaths,
  fillStrategy,
  llmAlias,
  isHybridStrategy,
  sqlMappings,
  xmlText,
  documentRevision,
  xmlDirty,
  buildInfo,
  validationResult,
  xmlSyncHint,
  error,
  generating,
  filling,
  validating,
  autoValidateAfterFill,
  preserveFilled,
  getEditorXmlText,
  setProgrammaticXml,
  addHistoryEntry,
  focusResultsTab,
}) {
  const fillStatusMessage = ref('')
  const fillPercent = ref(0)
  const fillElapsedSeconds = ref(0)
  const fillProvenance = ref({})
  const fillWarnings = ref([])

  let generateRequestSeq = 0
  let fillElapsedTimer = null
  let fillAbortController = null
  let inlineValidationTimer = null
  let disposed = false

  watch([documentRevision, schemaId], () => {
    cancelFill()
  }, { flush: 'sync' })

  function documentGuard() {
    const revision = documentRevision.value
    const schema = schemaId.value
    return () => !disposed && revision === documentRevision.value && schema === schemaId.value
  }

  const canGenerate = computed(() => Boolean(schemaId.value && rootElement.value))
  const canValidate = computed(() => Boolean(schemaId.value && xmlText.value))

  const fillElapsedLabel = computed(() => {
    const seconds = fillElapsedSeconds.value
    if (seconds < 60) return `${seconds}s`
    const minutes = Math.floor(seconds / 60)
    const remainder = seconds % 60
    return `${minutes}m ${remainder}s`
  })

  function startFillProgressTimer() {
    fillElapsedSeconds.value = 0
    clearInterval(fillElapsedTimer)
    fillElapsedTimer = setInterval(() => {
      fillElapsedSeconds.value += 1
    }, 1000)
  }

  function stopFillProgressTimer() {
    clearInterval(fillElapsedTimer)
    fillElapsedTimer = null
  }

  function resetFillProgress() {
    fillStatusMessage.value = ''
    fillPercent.value = 0
    fillElapsedSeconds.value = 0
    fillProvenance.value = {}
    fillWarnings.value = []
  }

  async function generate() {
    if (filling.value) return
    const current = documentGuard()
    const requestSeq = ++generateRequestSeq
    generating.value = true
    error.value = ''
    try {
      const config = {
        schema_id: schemaId.value,
        root_element: rootElement.value,
        mode: mode.value,
        repeat_count: repeatCount.value,
        repeat_overrides: repeatOverrides.value,
        custom_paths: mode.value === 'custom' ? customPaths.value : [],
      }
      const result = await generateXml(config)
      if (requestSeq !== generateRequestSeq || !current()) return
      await setProgrammaticXml(result.xml_text)
      buildInfo.value = result
      validationResult.value = null
      addHistoryEntry({
        type: 'generate',
        schema_id: schemaId.value,
        root_element: rootElement.value,
        mode: mode.value,
        xml_text: result.xml_text,
        node_count: result.node_count,
        warnings: result.warnings || [],
      })
      if (result.warnings?.length) {
        focusResultsTab()
      }
    } catch (e) {
      if (requestSeq === generateRequestSeq) error.value = e.message
    } finally {
      if (requestSeq === generateRequestSeq) generating.value = false
    }
  }

  async function runValidation() {
    if (!schemaId.value || !xmlText.value) return
    const current = documentGuard()

    validating.value = true
    error.value = ''
    try {
      const result = await validateXml(schemaId.value, getEditorXmlText())
      if (!current()) return
      validationResult.value = result
      if (validationResult.value?.valid === true) {
        xmlSyncHint.value = ''
      } else if (validationResult.value?.valid === false) {
        focusResultsTab()
      }
    } catch (e) {
      if (!current()) return
      error.value = e.message
      validationResult.value = null
    } finally {
      validating.value = false
    }
  }

  function scheduleInlineValidation() {
    if (inlineValidationTimer) clearTimeout(inlineValidationTimer)
    inlineValidationTimer = setTimeout(async () => {
      inlineValidationTimer = null
      if (!schemaId.value || !xmlText.value || generating.value || filling.value) return
      try {
        const current = documentGuard()
        const result = await validateXml(schemaId.value, getEditorXmlText())
        if (!current()) return
        validationResult.value = result
        if (result?.valid === true) xmlSyncHint.value = ''
      } catch {
        // Inline validation failures are silent — errors show up via manual validate
      }
    }, 800)
  }

  watch([xmlText, xmlDirty], ([text, dirty]) => {
    if (!dirty) return
    if (!text) {
      if (inlineValidationTimer) {
        clearTimeout(inlineValidationTimer)
        inlineValidationTimer = null
      }
      return
    }
    scheduleInlineValidation()
  })

  async function fill() {
    if (filling.value || generating.value || disposed) return
    const input = getEditorXmlText()
    if (!input?.trim()) {
      error.value = 'Добавьте XML перед заполнением'
      return
    }
    const current = documentGuard()
    filling.value = true
    error.value = ''
    resetFillProgress()
    fillStatusMessage.value = 'Запуск заполнения…'
    startFillProgressTimer()
    const controller = new AbortController()
    fillAbortController = controller
    const active = () => current() && !controller.signal.aborted
    try {
      const request = {
        schema_id: schemaId.value,
        xml_text: input,
        strategy: fillStrategy.value,
        preserve_filled: preserveFilled.value,
      }
      if (llmAlias.value) {
        request.llm_alias = llmAlias.value
      }
      if (isHybridStrategy.value) {
        request.sql_mappings = sqlMappings.value
          .filter((m) => m.query?.trim() && m.target_element?.trim())
          .map((m) => ({
            query: m.query,
            target_element: m.target_element,
            target_path: m.target_path?.trim() || null,
            fields: Object.fromEntries(
              m.fields.filter((f) => f.db_col && f.xml_attr).map((f) => [f.db_col, f.xml_attr]),
            ),
            db_alias: m.db_alias || null,
          }))
      }
      const result = await fillXmlStream(
        request,
        ({ step, message, percent }) => {
          if (!active()) return
          const translated = translateFillStep(step)
          if (translated) fillStatusMessage.value = translated
          else if (message) fillStatusMessage.value = message
          if (typeof percent === 'number') fillPercent.value = percent
        },
        { signal: controller.signal },
      )
      if (!active() || getEditorXmlText() !== input) return
      fillAbortController = null
      await setProgrammaticXml(result.xml_text)
      if (disposed || schemaId.value !== request.schema_id || xmlText.value !== result.xml_text) return
      const sameResult = documentGuard()
      xmlDirty.value = false
      fillProvenance.value = result.provenance || {}
      fillWarnings.value = result.warnings || []
      if (autoValidateAfterFill.value) {
        await runValidation()
      } else {
        validationResult.value = null
      }
      if (!sameResult()) return
      addHistoryEntry({
        type: 'fill',
        schema_id: schemaId.value,
        root_element: rootElement.value,
        xml_text: xmlText.value,
        node_count: buildInfo.value?.node_count ?? null,
        warnings: buildInfo.value?.warnings || [],
        validation_valid: validationResult.value?.valid ?? null,
      })
    } catch (e) {
      if (controller.signal.aborted || e.name === 'AbortError') {
        fillStatusMessage.value = translateFillStep('cancelled')
      } else {
        error.value = e.message
      }
    } finally {
      fillAbortController = null
      stopFillProgressTimer()
      filling.value = false
    }
  }

  function cancelFill() {
    fillAbortController?.abort()
  }

  async function validate() {
    await runValidation()
  }

  function dispose() {
    disposed = true
    generateRequestSeq++
    cancelFill()
    stopFillProgressTimer()
    if (inlineValidationTimer) clearTimeout(inlineValidationTimer)
  }

  return {
    canGenerate,
    canValidate,
    fillStatusMessage,
    fillPercent,
    fillElapsedLabel,
    fillProvenance,
    fillWarnings,
    generate,
    fill,
    cancelFill,
    validate,
    dispose,
  }
}
