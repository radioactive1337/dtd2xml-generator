import { ref, computed, watch, nextTick } from 'vue'
import {
  canonicalizeXmlElementName,
  canonicalizeXmlElementPaths,
  extractXmlElementPaths,
  normalizeElementPathsForTreeSync,
} from '../../utils/xmlPaths'

const TREE_SYNC_DEBOUNCE_MS = 600

function pathsSyncKey(paths) {
  return [...paths].sort().join('\0')
}

export function useGeneratorXml({
  schemaId,
  schemaRevision = schemaId,
  elements,
  rootElement,
  mode,
  dtdElementPaths,
  tree,
  generating,
  filling,
  dtdCollapsed,
  initial = {},
}) {
  const xmlText = ref(initial.xmlText ?? '')
  const documentRevision = ref(0)
  const source = ref(initial.source ?? 'empty')
  const documentName = ref(initial.documentName ?? '')
  const personalRecord = ref(initial.personalRecord ?? null)
  // The text survives Monaco model recreation. Older dirty drafts have no known baseline.
  const savedXml = ref(initial.xmlDirty ? initial.savedXml ?? null : xmlText.value)
  const xmlDirty = computed(() => xmlText.value !== savedXml.value)
  // Source and buildInfo cannot prove that a restored draft was never edited.
  const generatedXml = ref(initial.unchangedBuild === true ? xmlText.value : null)
  const unchangedBuild = computed(() => xmlText.value === generatedXml.value)
  const buildInfo = ref(null)
  const validationResult = ref(null)
  const xmlSyncHint = ref('')
  const xmlEditorRef = ref(null)

  watch([schemaId, schemaRevision, documentRevision], clearGenerationState, { flush: 'sync' })
  let skipModeSync = false
  let treeSyncTimer = null
  let lastSyncedPathsKey = ''

  const availableElementPaths = computed(() => {
    const text = xmlText.value.trim()
    if (!text) return dtdElementPaths.value
    try {
      const parsed = extractXmlElementPaths(text, { skipFormat: true })
      if (parsed?.elementPaths?.length) {
        return canonicalizeXmlElementPaths(parsed.elementPaths, elements.value)
      }
    } catch {
      // malformed or partial XML in editor
    }
    return dtdElementPaths.value
  })

  watch(mode, async (val, oldVal) => {
    if (val === 'custom') {
      dtdCollapsed.value = true
      if (!skipModeSync && oldVal !== 'custom' && getEditorXmlText()?.trim()) {
        await nextTick()
        await applyXmlPathsFromEditor(getEditorXmlText())
      }
    } else if (!schemaId.value) {
      dtdCollapsed.value = false
    }
  })

  function goToValidationError(err) {
    if (!err?.line) return
    xmlEditorRef.value?.goToPosition(err.line, err.column)
  }

  function goToFillWarning(warning) {
    if (!warning?.line) return
    xmlEditorRef.value?.goToPosition(warning.line, 1)
  }

  function getEditorXmlText() {
    return xmlEditorRef.value?.getValue?.() ?? xmlText.value
  }

  async function setProgrammaticXml(text, { dirty = false, origin = 'empty', name = '', record = null } = {}) {
    documentRevision.value++
    source.value = origin
    documentName.value = name
    personalRecord.value = record
    xmlText.value = text || ''
    if (!dirty) savedXml.value = xmlText.value
    if (origin === 'generated') generatedXml.value = xmlText.value
    // Undo of a fill can restore the build. A no-op fill itself still needs protection.
    else if (origin !== 'filled' || xmlText.value === generatedXml.value) generatedXml.value = null
    xmlEditorRef.value?.setValue?.(xmlText.value)
    await nextTick()
  }

  function markSaved(revision, record) {
    if (revision !== documentRevision.value) return false
    return applySavedRecord(revision, record, xmlText.value)
  }

  function applySavedRecord(revision, record, snapshot) {
    // Edits can continue while the library writes the submitted snapshot.
    savedXml.value = snapshot
    source.value = 'personal'
    personalRecord.value = record
    documentName.value = record.name
    return revision === documentRevision.value
  }

  function onEditorContentChange(text) {
    if (text === xmlText.value) return
    documentRevision.value++
    if (source.value === 'empty') source.value = 'manual'
    xmlText.value = text || ''
    scheduleTreeSyncFromEditor()
  }

  function scheduleTreeSyncFromEditor() {
    if (mode.value !== 'custom') return
    if (treeSyncTimer) clearTimeout(treeSyncTimer)
    treeSyncTimer = setTimeout(() => {
      treeSyncTimer = null
      void syncTreeFromEditorIfChanged()
    }, TREE_SYNC_DEBOUNCE_MS)
  }

  async function syncTreeFromEditorIfChanged() {
    if (mode.value !== 'custom' || generating.value || filling.value) return

    const trimmed = getEditorXmlText()?.trim()
    if (!trimmed) {
      lastSyncedPathsKey = ''
      return
    }

    try {
      const parsed = extractXmlElementPaths(trimmed, { skipFormat: true })
      if (!parsed?.elementPaths?.length) return

      const canonicalElementPaths = canonicalizeXmlElementPaths(parsed.elementPaths, elements.value)
      const syncPaths = normalizeElementPathsForTreeSync(canonicalElementPaths)
      const key = pathsSyncKey(syncPaths)
      if (key === lastSyncedPathsKey) return

      await applyXmlPathsFromEditor(trimmed, { quiet: true })
      lastSyncedPathsKey = key
    } catch {
      // Ignore malformed XML while the user is editing.
    }
  }

  async function onDocumentPaste(text) {
    onEditorContentChange(text)
    if (schemaId.value) {
      await syncFromPastedXml(text)
    }
  }

  async function applyXmlPathsFromEditor(text, { quiet = false } = {}) {
    const revision = documentRevision.value
    const schema = schemaRevision.value
    const current = () => revision === documentRevision.value && schema === schemaRevision.value
    const trimmed = text?.trim()
    if (!trimmed) {
      xmlSyncHint.value = ''
      lastSyncedPathsKey = ''
      return
    }

    try {
      const parsed = extractXmlElementPaths(trimmed)
      if (!parsed) return

      const { rootTag, elementPaths } = parsed
      const canonicalRootTag = canonicalizeXmlElementName(rootTag, elements.value)
      const canonicalElementPaths = canonicalizeXmlElementPaths(elementPaths, elements.value)
      const syncPaths = normalizeElementPathsForTreeSync(canonicalElementPaths)

      if (!rootTag) {
        xmlSyncHint.value = 'В XML нет корневого элемента — выберите корень вручную'
        return
      }

      if (!elements.value.includes(canonicalRootTag)) {
        xmlSyncHint.value = `Корневой элемент «${rootTag}» не описан в DTD`
        return
      }

      xmlSyncHint.value = ''
      if (canonicalRootTag && rootElement.value !== canonicalRootTag) {
        rootElement.value = canonicalRootTag
        await nextTick()
      }
      if (!current()) return
      await tree?.applyXmlElementPaths(canonicalElementPaths, { quiet, current })
      if (current()) lastSyncedPathsKey = pathsSyncKey(syncPaths)
    } catch (e) {
      xmlSyncHint.value = e.message || 'Не удалось разобрать пути элементов в XML'
    }
  }

  async function syncFromPastedXml(text) {
    const trimmed = text?.trim()
    if (!trimmed) {
      xmlSyncHint.value = ''
      return
    }

    try {
      const parsed = extractXmlElementPaths(trimmed)
      if (!parsed) return

      const { rootTag } = parsed
      const canonicalRootTag = canonicalizeXmlElementName(rootTag, elements.value)

      if (!rootTag) {
        xmlSyncHint.value = 'В XML нет корневого элемента — выберите корень вручную'
        return
      }

      if (!elements.value.includes(canonicalRootTag)) {
        xmlSyncHint.value = `Корневой элемент «${rootTag}» не описан в DTD`
        return
      }

      xmlSyncHint.value = ''
      skipModeSync = true
      mode.value = 'custom'
      await nextTick()
      skipModeSync = false
      await applyXmlPathsFromEditor(text)
    } catch (e) {
      xmlSyncHint.value = e.message || 'Не удалось синхронизировать XML из редактора'
    }
  }

  function clearGenerationState() {
    buildInfo.value = null
    validationResult.value = null
    xmlSyncHint.value = ''
  }

  async function onEditorClear() {
    clearGenerationState()
    lastSyncedPathsKey = ''
    if (treeSyncTimer) {
      clearTimeout(treeSyncTimer)
      treeSyncTimer = null
    }
    await setProgrammaticXml('', { dirty: false })
  }

  function dispose() {
    if (treeSyncTimer) clearTimeout(treeSyncTimer)
  }

  return {
    xmlText,
    source,
    documentName,
    personalRecord,
    markSaved,
    applySavedRecord,
    documentRevision,
    xmlDirty,
    savedXml,
    unchangedBuild,
    buildInfo,
    validationResult,
    xmlSyncHint,
    xmlEditorRef,
    availableElementPaths,
    goToValidationError,
    goToFillWarning,
    getEditorXmlText,
    setProgrammaticXml,
    onEditorContentChange,
    onEditorClear,
    onDocumentPaste,
    syncFromPastedXml,
    syncTreeFromEditorIfChanged,
    clearGenerationState,
    dispose,
  }
}
