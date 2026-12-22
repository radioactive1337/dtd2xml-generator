import { ref, computed, watch } from 'vue'
import { generateXml } from '../../api/generate'
import { fillXmlStream } from '../../api/fill'
import { validateXml } from '../../api/validate'
import { translateFillStep } from '../../utils/fillProgress'

export function useGeneratorActions({
  schemaId,
  schemaRevision = schemaId,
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
  unchangedBuild,
  personalRecord,
  documentName,
  elements,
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
  syncTree = () => {},
}) {
  const fillStatusMessage = ref('')
  const fillPercent = ref(0)
  const fillElapsedSeconds = ref(0)
  const fillProvenance = ref({})
  const fillWarnings = ref([])

  let generateRequestSeq = 0
  let generateController = null
  let validationController = null
  let fillElapsedTimer = null
  let fillAbortController = null
  let applyingFill = false
  let inlineValidationTimer = null
  const validationFailure = ref('')
  const validationStatus = computed(() => {
    if (validating.value) return 'Проверяем…'
    if (validationFailure.value) return 'Сбой проверки'
    if (validationResult.value?.valid) return 'Соответствует DTD'
    if (validationResult.value) return 'Ошибки XML'
    return buildInfo.value ? 'Сгенерировано' : 'Не проверено'
  })
  let validationSeq = 0
  let disposed = false

  watch([documentRevision, schemaId, schemaRevision], () => {
    if (!applyingFill) cancelFill()
    validationController?.abort()
    resetFillProgress()
    clearTimeout(inlineValidationTimer)
    validationSeq++
    validating.value = false
    validationFailure.value = ''
    error.value = ''
  }, { flush: 'sync' })

  watch([schemaId, schemaRevision, rootElement, mode, repeatCount, repeatOverrides, customPaths].filter(Boolean), () => {
    generateRequestSeq++
    generateController?.abort()
    generating.value = false
  }, { deep: true, flush: 'sync' })

  watch(documentRevision, () => {
    if (xmlDirty.value && !filling.value && !validating.value) scheduleInlineValidation()
  })

  function documentGuard() {
    const revision = documentRevision.value
    const schema = schemaId.value
    const schemaVersion = schemaRevision.value
    return () => !disposed && revision === documentRevision.value && schema === schemaId.value && schemaVersion === schemaRevision.value
  }

  const canGenerate = computed(() => Boolean(schemaId.value && elements.value.includes(rootElement.value)))
  const canValidate = computed(() => Boolean(schemaId.value && xmlText.value.trim()))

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
    if (filling.value || disposed || !canGenerate.value) return
    const current = documentGuard()
    const requestSeq = ++generateRequestSeq
    generateController?.abort()
    const controller = new AbortController()
    generateController = controller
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
      const result = await generateXml(config, controller.signal)
      if (requestSeq !== generateRequestSeq || !current()) return
      const applied = setProgrammaticXml(result.xml_text, {
        origin: 'generated', name: documentName.value || config.root_element,
        record: personalRecord.value, dirty: true,
      })
      const sameResult = documentGuard()
      await applied
      if (!sameResult() || requestSeq !== generateRequestSeq) return
      buildInfo.value = result
      validationResult.value = null
      addHistoryEntry({
        type: 'generate',
        schema_id: schemaId.value,
        root_element: config.root_element,
        mode: config.mode,
        xml_text: result.xml_text,
        node_count: result.node_count,
        warnings: result.warnings || [],
      })
    } catch (e) {
      if (current() && requestSeq === generateRequestSeq) error.value = e.message
    } finally {
      if (generateController === controller) generateController = null
      if (requestSeq === generateRequestSeq) generating.value = false
    }
  }

  async function runValidation() {
    clearTimeout(inlineValidationTimer)
    if (!canValidate.value || disposed) return
    const seq = ++validationSeq
    const sameDocument = documentGuard()
    const current = () => seq === validationSeq && sameDocument()
    validationController?.abort()
    const controller = new AbortController()
    validationController = controller
    validating.value = true
    validationResult.value = null
    validationFailure.value = ''
    try {
      const result = await validateXml(schemaId.value, getEditorXmlText(), controller.signal)
      if (!current()) return
      const failure = result.errors?.find(err => err.message?.startsWith('DTD error:'))
      if (failure) {
        validationFailure.value = failure.message
        return
      }
      validationResult.value = result
      if (result.valid) xmlSyncHint.value = ''
    } catch (e) {
      if (current()) validationFailure.value = e.message || 'Проверка недоступна'
    } finally {
      if (validationController === controller) validationController = null
      if (current()) validating.value = false
    }
  }

  function scheduleInlineValidation() {
    clearTimeout(inlineValidationTimer)
    if (canValidate.value) inlineValidationTimer = setTimeout(runValidation, 800)
  }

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
    const active = () => current() && fillAbortController === controller && !controller.signal.aborted
    const shouldValidate = autoValidateAfterFill.value
    const inputRoot = rootElement.value
    const inputBuild = buildInfo.value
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
      applyingFill = true
      const applied = setProgrammaticXml(result.xml_text, {
        origin: 'filled',
        name: documentName.value || inputRoot,
        record: personalRecord.value,
        dirty: xmlDirty.value || result.xml_text !== input,
      })
      applyingFill = false
      const sameResult = documentGuard()
      await applied
      if (!sameResult()) return
      clearTimeout(inlineValidationTimer)
      fillProvenance.value = result.provenance || {}
      fillWarnings.value = result.warnings || []
      fillAbortController = null
      stopFillProgressTimer()
      filling.value = false
      void syncTree()
      if (shouldValidate) await runValidation()
      if (!sameResult()) return
      addHistoryEntry({
        type: 'fill',
        schema_id: schemaId.value,
        root_element: inputRoot,
        xml_text: result.xml_text,
        node_count: inputBuild?.node_count ?? null,
        warnings: inputBuild?.warnings || [],
        validation_valid: validationResult.value?.valid ?? null,
      })
    } catch (e) {
      if (!active()) return
      if (controller.signal.aborted || e.name === 'AbortError') {
        fillStatusMessage.value = translateFillStep('cancelled')
      } else {
        error.value = e.message
      }
    } finally {
      applyingFill = false
      if (fillAbortController === controller) releaseFill()
    }
  }

  function cancelFill() {
    if (!fillAbortController) return
    fillAbortController.abort()
    releaseFill()
    fillStatusMessage.value = translateFillStep('cancelled')
  }

  function releaseFill() {
    fillAbortController = null
    stopFillProgressTimer()
    filling.value = false
  }

  async function validate() {
    await runValidation()
  }

  function dispose() {
    disposed = true
    generateRequestSeq++
    generateController?.abort()
    validationController?.abort()
    cancelFill()
    stopFillProgressTimer()
    if (inlineValidationTimer) clearTimeout(inlineValidationTimer)
  }

  return {
    validationStatus,
    validationFailure,
    scheduleInlineValidation,
    canGenerate,
    needsGenerationConfirmation: computed(() => !!xmlText.value && !unchangedBuild.value),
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
