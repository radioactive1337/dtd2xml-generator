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
  elements,
  rootElement,
  mode,
  dtdElementPaths,
  structureTabRef,
  generating,
  filling,
  dtdCollapsed,
}) {
  const xmlText = ref('')
  const documentRevision = ref(0)
  const source = ref('empty')
  const documentName = ref('')
  const personalRecord = ref(null)
  const xmlDirty = ref(false)
  const liveXmlText = ref('')
  const buildInfo = ref(null)
  const validationResult = ref(null)
  const xmlSyncHint = ref('')
  const xmlEditorRef = ref(null)

  watch([schemaId, documentRevision], clearGenerationState, { flush: 'sync' })
  let skipModeSync = false
  let treeSyncTimer = null
  let lastSyncedPathsKey = ''

  const availableElementPaths = computed(() => {
    const text = (liveXmlText.value || xmlText.value || '').trim()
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
    liveXmlText.value = xmlText.value = text || ''
    xmlDirty.value = dirty
    xmlEditorRef.value?.setValue?.(xmlText.value)
    await nextTick()
  }

  function markSaved(revision, record) {
    if (revision !== documentRevision.value) return false
    source.value = 'personal'
    personalRecord.value = record
    documentName.value = record.name
    xmlDirty.value = false
    return true
  }

  function onEditorContentChange(text) {
    if (text === xmlText.value) return
    documentRevision.value++
    if (source.value === 'empty') source.value = 'manual'
    liveXmlText.value = text || ''
    xmlText.value = text || ''
    xmlDirty.value = true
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

  async function onXmlFileImported({ text, fileName }) {
    validationResult.value = null
    buildInfo.value = null
    await setProgrammaticXml(text, { origin: 'import', name: fileName })
    if (schemaId.value) {
      await syncFromPastedXml(text)
    }
  }

  async function onDocumentPaste(text) {
    onEditorContentChange(text)
    if (schemaId.value) {
      await syncFromPastedXml(text)
    }
  }

  async function waitForDtdTreeRef(maxAttempts = 5) {
    for (let i = 0; i < maxAttempts; i += 1) {
      const treeRef = structureTabRef.value?.dtdTreeRef
      if (treeRef) return treeRef
      await nextTick()
    }
    return structureTabRef.value?.dtdTreeRef
  }

  async function applyXmlPathsFromEditor(text, { quiet = false } = {}) {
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
      const treeRef = await waitForDtdTreeRef()
      await treeRef?.applyXmlElementPaths(canonicalElementPaths, { quiet })
      lastSyncedPathsKey = pathsSyncKey(syncPaths)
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
      await waitForDtdTreeRef()
      await applyXmlPathsFromEditor(text)
    } catch (e) {
      xmlSyncHint.value = e.message || 'Не удалось синхронизировать XML из редактора'
    }
  }

  async function restoreFromHistory(entry, clearError) {
    if (!entry?.xml_text) return
    if (clearError) clearError.value = ''
    await setProgrammaticXml(entry.xml_text, { origin: 'history', name: entry.root_element })
    if (schemaId.value) await syncFromPastedXml(entry.xml_text)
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
    documentRevision,
    xmlDirty,
    liveXmlText,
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
    onXmlFileImported,
    onDocumentPaste,
    syncFromPastedXml,
    restoreFromHistory,
    clearGenerationState,
    dispose,
  }
}
