import { ref, computed, watch, onMounted, onActivated, onBeforeUnmount, nextTick } from 'vue'
import { listSchemas } from '../../api/dtd'
import { getConfigAliases } from '../../api/config'
import { pickPrimarySchema, normalizeDtdUploadResult, normalizeDtdListResult } from '../../utils/dtdSchema'
import { clearAllDatalistState } from '../../utils/datalistInput'
import { formatElements } from '../../utils/ruPlural'
import { peekXmlRootElement } from '../../utils/xmlPaths'
import { translateApiError } from '../../utils/apiErrors'
import { extractPushWarnings } from '../../utils/gitPushWarnings'
import { useGenerationHistory } from '../useGenerationHistory'
import { useXmlLibrary } from '../useXmlLibrary'
import { useAnonymizeHandoff } from '../useAnonymizeHandoff'
import { allowReplacement, logoutGuard } from '../documentDialogs'
import { useGeneratorLayout } from './useGeneratorLayout'
import { useGeneratorTabs, leftTabs } from './useGeneratorTabs'
import { useGeneratorMapping } from './useGeneratorMapping'
import { useGeneratorSchema } from './useGeneratorSchema'
import { useGeneratorXml } from './useGeneratorXml'
import { useGeneratorActions } from './useGeneratorActions'
import { useGeneratorCompare } from './useGeneratorCompare'
import { usesDbFill } from '../../utils/fillStrategies'

export function useGenerator() {
  const error = ref('')
  const fillStrategy = ref('ai')
  const structureKey = ref(0)
  const structureTabRef = ref(null)
  const generatorRef = ref(null)
  const generating = ref(false)
  const filling = ref(false)
  const validating = ref(false)

  const isHybridStrategy = computed(() => usesDbFill(fillStrategy.value))

  const layout = useGeneratorLayout()
  const { dtdCollapsed } = layout
  const schema = useGeneratorSchema()

  const mapping = useGeneratorMapping({
    schemaId: schema.schemaId,
    elements: schema.elements,
    error,
    isHybridStrategy,
    fillStrategy,
  })

  const xml = useGeneratorXml({
    schemaId: schema.schemaId,
    elements: schema.elements,
    rootElement: schema.rootElement,
    mode: schema.mode,
    dtdElementPaths: schema.dtdElementPaths,
    structureTabRef,
    generating,
    filling,
    dtdCollapsed,
  })

  const {
    history: generationHistory,
    addEntry: addHistoryEntry,
    removeEntry: removeHistoryEntry,
    clearHistory: clearGenerationHistory,
    maxEntries: historyMaxEntries,
  } = useGenerationHistory()

  const tabs = useGeneratorTabs({
    hasMappingBlockers: mapping.hasMappingBlockers,
    hasLlmBlocker: mapping.hasLlmBlocker,
    isHybridStrategy,
    sqlMappings: mapping.sqlMappings,
    validationResult: xml.validationResult,
    buildInfo: xml.buildInfo,
    xmlSyncHint: xml.xmlSyncHint,
    fillStrategy,
  })

  async function onLoadLibraryDocument(xmlText, origin = 'anonymized', doc = {}) {
    if (!await canReplace('Заменить текущий XML')) return
    xml.clearGenerationState()
    await xml.setProgrammaticXml(xmlText, {
      origin, name: doc.name || doc.filename, record: origin === 'personal' ? doc : null,
    })
    if (schema.schemaId.value) {
      await xml.syncFromPastedXml(xmlText)
      actions.scheduleInlineValidation()
    }
  }

  // XML handed over from the anonymization page (in-memory only).
  const anonymizeHandoff = useAnonymizeHandoff()

  async function consumeAnonymizeHandoff() {
    const xmlText = anonymizeHandoff.consume()
    if (!xmlText) return
    await onLoadLibraryDocument(xmlText)
    error.value = ''
  }

  const xmlLibrary = useXmlLibrary({ onLoadDocument: onLoadLibraryDocument })
  const categoryDocuments = ref({})
  const loadingCategory = ref(null)

  const canSaveLibraryDocument = computed(
    () => !!xml.xmlText.value.trim(),
  )

  const gitPushEnabled = computed(() => {
    const status = xmlLibrary.syncStatus.value
    if (!status?.push_enabled) return false
    if (status.git_auth_required && !status.git_configured) return false
    return true
  })

  const gitPushMessage = ref('')
  const gitPushError = ref('')
  const gitPushWarnings = ref([])
  const gitPushWarningCount = ref(0)

  function resetGitPushFeedback() {
    gitPushMessage.value = ''
    gitPushError.value = ''
    gitPushWarnings.value = []
    gitPushWarningCount.value = 0
  }

  function clearGitPushWarnings() {
    gitPushWarnings.value = []
    gitPushWarningCount.value = 0
  }

  async function handleGitPush({ filename, commitMessage, acknowledgeWarnings = false }) {
    const xmlText = xml.getEditorXmlText() || xml.xmlText.value || ''
    const peekedRoot = peekXmlRootElement(xmlText)
    const rootElement = peekedRoot || schema.rootElement.value
    const schemaId = schema.schemaId.value
    if (!rootElement) {
      gitPushError.value = 'Не удалось определить корневой элемент документа'
      return
    }
    if (!schemaId) {
      gitPushError.value = 'Выберите DTD-схему перед отправкой в Git'
      return
    }
    gitPushMessage.value = ''
    gitPushError.value = ''
    clearGitPushWarnings()
    try {
      const result = await xmlLibrary.pushToGit({
        rootElement,
        filename,
        xmlText,
        schemaId,
        commitMessage,
        acknowledgeWarnings,
      })
      clearGitPushWarnings()
      if (result?.status === 'ok') {
        gitPushMessage.value = result.overwritten
          ? `Файл обновлён: ${result.path}`
          : `Файл добавлен: ${result.path}`
        categoryDocuments.value = {}
      } else if (result?.status === 'unchanged') {
        gitPushMessage.value = result.message || 'Изменений нет'
      }
    } catch (err) {
      const pending = extractPushWarnings(err)
      if (pending) {
        gitPushWarnings.value = pending.warnings
        gitPushWarningCount.value = pending.warningCount
        gitPushError.value = ''
        return
      }
      gitPushError.value = translateApiError(
        err?.message || err?.response?.data?.detail || String(err),
      )
    }
  }

  async function handleLibraryExpandCategory(category) {
    loadingCategory.value = category
    try {
      const docs = await xmlLibrary.loadCategoryDocuments(category)
      categoryDocuments.value = {
        ...categoryDocuments.value,
        [category]: [...docs],
      }
    } finally {
      loadingCategory.value = null
    }
  }

  async function handleLibrarySync() {
    try {
      await xmlLibrary.syncFromGit()
      categoryDocuments.value = {}
    } catch {
      // Error surfaced via libraryError.
    }
  }

  const saving = ref(false)

  async function handleLibrarySave(asCopy = false) {
    if (saving.value || !canSaveLibraryDocument.value) return false
    const revision = xml.documentRevision.value
    saving.value = true
    try {
      const saved = await xmlLibrary.saveCurrentDocument({
        name: (xml.documentName.value || schema.rootElement.value || 'document').replace(/\.xml$/i, '').replaceAll(':', '-'),
        schemaId: schema.schemaId.value,
        xmlText: xml.getEditorXmlText(),
        record: xml.personalRecord.value,
        asCopy,
      })
      return !!saved && xml.markSaved(revision, saved)
    } finally {
      saving.value = false
    }
  }

  function canReplace(action, reset = false) {
    return !saving.value && allowReplacement(xml, handleLibrarySave, action, reset)
  }

  function warnBeforeUnload(event) {
    if (!xml.xmlDirty.value) return
    event.preventDefault()
    event.returnValue = true
  }

  logoutGuard.value = () => canReplace('Выйти из аккаунта')
  window.addEventListener('beforeunload', warnBeforeUnload)

  async function handleCreatePersonalFolder(name) {
    try {
      await xmlLibrary.createFolder(name)
    } catch {
      // libraryError is set in useXmlLibrary
    }
  }

  async function handleRenamePersonalFolder(name, nextName) {
    try {
      await xmlLibrary.renameFolder(name, nextName)
    } catch {
      // libraryError is set in useXmlLibrary
    }
  }

  async function handleDeletePersonalFolder(name) {
    try {
      await xmlLibrary.removeFolder(name)
    } catch {
      // libraryError is set in useXmlLibrary
    }
  }

  async function handleMovePersonalDocument(name, folder) {
    try {
      await xmlLibrary.moveDocumentToFolder(name, folder)
    } catch {
      // libraryError is set in useXmlLibrary
    }
  }

  async function handleLibraryDeletePersonal(name) {
    try {
      await xmlLibrary.removePersonalDocument(name)
    } catch (err) {
      xmlLibrary.personalError.value = err?.response?.data?.detail || err?.message || String(err)
    }
  }

  const shareDialogOpen = ref(false)
  const shareDialogMode = ref('personal')
  const shareDialogDocumentName = ref('')
  const shareDialogSubmitting = ref(false)
  const shareDialogError = ref('')

  function openSharePersonalDialog(name) {
    shareDialogMode.value = 'personal'
    shareDialogDocumentName.value = name
    shareDialogError.value = ''
    shareDialogOpen.value = true
  }

  function openShareInlineDialog() {
    shareDialogMode.value = 'inline'
    shareDialogDocumentName.value = ''
    shareDialogError.value = ''
    shareDialogOpen.value = true
  }

  function closeShareDialog() {
    if (shareDialogSubmitting.value) return
    shareDialogOpen.value = false
    shareDialogError.value = ''
  }

  async function handleShareSubmit({ recipientUsername, message, name }) {
    shareDialogSubmitting.value = true
    shareDialogError.value = ''
    try {
      if (shareDialogMode.value === 'personal') {
        await xmlLibrary.sharePersonalDocument(
          shareDialogDocumentName.value,
          recipientUsername,
          message,
        )
      } else {
        const xmlText = xml.getEditorXmlText() || xml.xmlText.value || ''
        await xmlLibrary.shareCurrentDocument({
          name: name || shareDialogDocumentName.value,
          schemaId: schema.schemaId.value,
          xmlText,
          recipientUsername,
          message,
        })
      }
      shareDialogOpen.value = false
    } catch (err) {
      const detail = err?.response?.data?.detail
      if (detail && typeof detail === 'object') {
        shareDialogError.value = translateApiError(detail.message || 'Пользователь не найден')
      } else {
        shareDialogError.value = translateApiError(detail || err?.message || String(err))
      }
    } finally {
      shareDialogSubmitting.value = false
    }
  }

  watch(tabs.activeTab, (tab) => {
    if (tab === 'library') {
      xmlLibrary.refreshSharedCategories()
      xmlLibrary.refreshPersonalDocuments()
    }
  })

  const actions = useGeneratorActions({
    schemaId: schema.schemaId,
    rootElement: schema.rootElement,
    elements: schema.elements,
    mode: schema.mode,
    repeatCount: schema.repeatCount,
    repeatOverrides: schema.repeatOverrides,
    customPaths: schema.customPaths,
    fillStrategy,
    llmAlias: mapping.llmAlias,
    isHybridStrategy,
    sqlMappings: mapping.sqlMappings,
    xmlText: xml.xmlText,
    documentRevision: xml.documentRevision,
    xmlDirty: xml.xmlDirty,
    personalRecord: xml.personalRecord,
    documentName: xml.documentName,
    buildInfo: xml.buildInfo,
    validationResult: xml.validationResult,
    xmlSyncHint: xml.xmlSyncHint,
    error,
    generating,
    filling,
    validating,
    autoValidateAfterFill: tabs.autoValidateAfterFill,
    preserveFilled: tabs.preserveFilled,
    getEditorXmlText: xml.getEditorXmlText,
    setProgrammaticXml: xml.setProgrammaticXml,
    addHistoryEntry,
  })

  watch([xml.documentRevision, schema.schemaId], resetGitPushFeedback, { flush: 'sync' })

  const compare = useGeneratorCompare({
    schemaId: schema.schemaId,
    documentRevision: xml.documentRevision,
    getEditorXmlText: xml.getEditorXmlText,
    xmlEditorRef: xml.xmlEditorRef,
    llmAlias: mapping.llmAlias,
    elementDocs: schema.elementDocs,
  })

  const elementCountLabel = computed(() => formatElements(schema.dtdMeta.value.elementCount))

  async function onDtdUploaded(result) {
    xml.documentRevision.value++
    await schema.applyDtdUpload(result)
    mapping.resetMappings()
    if (isHybridStrategy.value) await mapping.refreshMappingPresets()
    xml.clearGenerationState()
    error.value = ''
    dtdCollapsed.value = true
    tabs.focusStructureTab()
    tabs.resetHybridTabSwitch()

    await nextTick()
    const editorXml = xml.getEditorXmlText()
    if (editorXml?.trim()) {
      await xml.syncFromPastedXml(editorXml)
      actions.scheduleInlineValidation()
    }
  }

  async function onEditorClear(reset = false) {
    if (!await canReplace(reset ? 'Сбросить генератор' : 'Очистить документ', reset)) return
    await xml.onEditorClear()
    if (!reset) return
    structureKey.value++
    fillStrategy.value = 'ai'
    mapping.llmAlias.value = mapping.defaultLlmAlias.value || mapping.llmAliases.value[0] || ''
    tabs.autoValidateAfterFill.value = true
    tabs.preserveFilled.value = true
    clearAllDatalistState()
    error.value = ''
    schema.rootElement.value = ''
    schema.mode.value = 'minimal'
    schema.repeatCount.value = 1
    schema.repeatOverrides.value = {}
    schema.customPaths.value = []
    mapping.resetMappings()
    mapping.mappingPresetName.value = ''
    compare.clearCompareReport()
    tabs.focusStructureTab()
  }

  watch(mapping.wizardOpen, async (isOpen) => {
    if (isOpen) {
      await nextTick()
      xml.liveXmlText.value = xml.getEditorXmlText() || xml.xmlText.value || ''
    }
  })

  async function refreshConnectionAliases() {
    const aliases = await getConfigAliases().catch(() => null)
    if (!aliases) return

    mapping.dbAliases.value = aliases.databases || []
    mapping.llmAliases.value = aliases.llm || []
    mapping.defaultLlmAlias.value = aliases.default_llm || ''

    const available = mapping.llmAliases.value
    const current = mapping.llmAlias.value
    if (current && available.includes(current)) return

    mapping.llmAlias.value = mapping.defaultLlmAlias.value || available[0] || ''
  }

  onMounted(async () => {
    // Run config-aliases fetch concurrently with schema loading so that LLM/DB
    // aliases are available as soon as possible (avoids a race where the user
    // triggers compare before aliases are populated).
    const aliasesPromise = refreshConnectionAliases()

    try {
      const listResult = normalizeDtdListResult(await listSchemas())
      const primary = pickPrimarySchema(listResult.schemas)
      if (primary) {
        await onDtdUploaded(
          normalizeDtdUploadResult({
            schemas: listResult.schemas,
            primary_schema_id: primary.schema_id,
            import_source: listResult.import_source,
            updated_at: listResult.updated_at,
            source_type: listResult.source_type,
            resolved_version: listResult.resolved_version,
          }),
        )
      }
    } catch {
      // No saved schemas or API unavailable.
    }

    await aliasesPromise

    await consumeAnonymizeHandoff()

    await Promise.all([xmlLibrary.refreshSharedCategories(), xmlLibrary.refreshPersonalDocuments()])
  })

  // GeneratorView is kept alive — refresh aliases when returning from Settings
  // (e.g. after deleting and recreating an LLM alias).
  let skipNextActivationRefresh = true
  onActivated(() => {
    if (skipNextActivationRefresh) {
      skipNextActivationRefresh = false
      return
    }
    refreshConnectionAliases()
    xmlLibrary.refreshSharedCategories()
    xmlLibrary.refreshPersonalDocuments()
    void consumeAnonymizeHandoff()
  })

  onBeforeUnmount(() => {
    logoutGuard.value = null
    window.removeEventListener('beforeunload', warnBeforeUnload)
    xml.dispose()
    mapping.dispose()
    actions.dispose()
    clearAllDatalistState()
  })

  return {
    generatorRef,
    structureKey,
    structureTabRef,
    ...layout,
    leftTabs,
    error,
    fillStrategy,
    isHybridStrategy,
    elementCountLabel,
    generationHistory,
    historyMaxEntries,
    removeHistoryEntry,
    clearGenerationHistory,
    onDtdUploaded,
    goToValidationError: xml.goToValidationError,
    goToFillWarning: xml.goToFillWarning,
    onEditorContentChange: xml.onEditorContentChange,
    onDocumentPaste: xml.onDocumentPaste,
    libraryActiveScope: xmlLibrary.activeScope,
    sharedCategories: xmlLibrary.sharedCategories,
    personalDocuments: xmlLibrary.personalDocuments,
    personalFolders: xmlLibrary.personalFolders,
    syncStatus: xmlLibrary.syncStatus,
    librarySyncing: xmlLibrary.syncing,
    libraryLoading: xmlLibrary.loading,
    gitPushSubmitting: xmlLibrary.gitPushing,
    libraryError: xmlLibrary.libraryError,
    canSaveLibraryDocument,
    gitPushEnabled,
    gitPushMessage,
    gitPushError,
    gitPushWarnings,
    gitPushWarningCount,
    resetGitPushFeedback,
    handleGitPush,
    categoryDocuments,
    loadingCategory,
    handleLibrarySync,
    handleLibraryExpandCategory,
    handleLibraryOpenShared: xmlLibrary.openSharedDocument,
    handleLibraryOpenPersonal: xmlLibrary.openPersonalDocument,
    handleLibrarySave,
    handleLibraryDeletePersonal,
    handleCreatePersonalFolder,
    handleRenamePersonalFolder,
    handleDeletePersonalFolder,
    handleMovePersonalDocument,
    shareDialogOpen,
    shareDialogMode,
    shareDialogDocumentName,
    shareDialogSubmitting,
    shareDialogError,
    openSharePersonalDialog,
    openShareInlineDialog,
    closeShareDialog,
    handleShareSubmit,
    ...schema,
    ...mapping,
    ...xml,
    onEditorClear,
    ...tabs,
    ...actions,
    ...compare,
    saving,
    async generate() {
      if (actions.canGenerate.value && await canReplace('Сгенерировать XML заново')) await actions.generate()
    },
    async restoreFromHistory(entry) {
      if (!entry?.xml_text || !await canReplace('Восстановить XML из истории')) return
      await xml.restoreFromHistory(entry, error)
      await actions.validate()
    },
    async onXmlFileImported(file) {
      if (!await canReplace('Импортировать файл')) return
      await xml.onXmlFileImported(file)
      actions.scheduleInlineValidation()
    },
    generating,
    filling,
    validating,
  }
}
