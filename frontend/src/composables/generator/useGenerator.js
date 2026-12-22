import { ref, computed, isRef, watch, onMounted, onBeforeUnmount } from 'vue'
import { listPresets } from '../../api/presets'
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
import { useAuth } from '../useAuth'
import { allowGeneration, allowReplacement, confirmDocumentClose, documentDialogs, logoutGuard, logoutNotice } from '../documentDialogs'
import { useGeneratorLayout } from './useGeneratorLayout'
import { leftTabs } from './useGeneratorTabs'
import { useSharedGeneratorMapping } from './useGeneratorMapping'
import { useSharedGeneratorSchema } from './useGeneratorSchema'
import { useGeneratorWorkspace } from './useGeneratorWorkspace'
import { decodeDocumentDraft, useWorkspaceDrafts } from './workspaceDrafts'

export function useGenerator(isActive) {
  const { user } = useAuth()
  const ownerId = user.value?.id
  let disposed = false
  let exiting = false
  const currentUser = () => !disposed && !exiting && user.value?.id === ownerId
  const generatorRef = ref(null)
  const layout = useGeneratorLayout()
  const { dtdCollapsed } = layout
  const sharedSchema = useSharedGeneratorSchema()
  const connections = useSharedGeneratorMapping()
  const treePresets = ref([])

  const {
    history: generationHistory,
    addEntry: addHistoryEntry,
    removeEntry: removeHistoryEntry,
    clearHistory: clearGenerationHistory,
    maxEntries: historyMaxEntries,
  } = useGenerationHistory()

  const xmlEditorRef = ref(null)
  const workspace = useGeneratorWorkspace({ sharedSchema, connections, dtdCollapsed, addHistoryEntry, treePresets }, xmlEditorRef)
  const initialDocument = workspace.create()
  const drafts = useWorkspaceDrafts(ownerId, workspace)
  const workspaceReady = ref(false)
  let initializing = null
  const { activeDocument, activeId, documents } = workspace
  const selected = {}
  for (const [key, value] of Object.entries(initialDocument)) {
    if (isRef(value)) {
      selected[key] = computed({
        get: () => activeDocument.value?.[key].value,
        set: next => { if (activeDocument.value) activeDocument.value[key].value = next },
      })
    } else if (typeof value === 'function') {
      selected[key] = (...args) => activeDocument.value?.[key](...args)
    }
  }
  selected.tree = computed(() => activeDocument.value?.tree)
  const schema = { ...sharedSchema, ...selected }
  const xml = selected
  const tabs = selected
  const mapping = { ...connections, ...selected }
  const sourceNames = {
    personal: 'Мои документы', shared: 'Эталон', import: 'Файл', history: 'История',
    anonymized: 'Анонимизация', copy: 'Копия', generated: 'Генерация',
  }
  const documentTabs = computed(() => documents.map(doc => ({
    id: doc.id,
    label: doc.displayName.value,
    origin: sourceNames[doc.personalRecord.value ? 'personal' : doc.source.value] || '',
    dirty: doc.xmlDirty.value,
    pinned: doc.pinned.value,
    busy: doc.filling.value,
  })))

  function renameDocument(id, label) {
    const doc = workspace.find(id)
    if (doc) doc.label.value = label
  }

  function documentCommand(command, id) {
    if (command === 'new') return workspace.create()
    if (command === 'duplicate') return workspace.duplicate(id)
    if (command === 'pin') return workspace.togglePin(id)
    if (command === 'save' || command === 'save-as') return handleLibrarySave(command === 'save-as', workspace.find(id))
    if (command === 'save-all') return saveAllDocuments()
    return requestClose(workspace.closeTargets(command, id))
  }

  function findPersonal(name) {
    return documents.find(doc => doc.personalRecord.value?.name === name)
  }

  function selectPersonal(name) {
    const doc = findPersonal(name)
    if (!doc) return false
    workspace.select(doc.id)
    return true
  }

  async function openSource(xmlText, origin, metadata = {}, reservation = workspace.beginOpen()) {
    if (!currentUser() || !xmlText?.trim()) return
    if (origin === 'personal' && selectPersonal(metadata.name)) return
    const doc = reservation.finish()
    if (!doc) return
    await doc.setProgrammaticXml(xmlText, {
      origin, name: metadata.name || metadata.filename || peekXmlRootElement(xmlText) || '',
      record: origin === 'personal' ? metadata : null,
    })
    if (!currentUser() || workspace.find(doc.id) !== doc) return
    if (schema.schemaId.value) await doc.syncFromPastedXml(xmlText)
    if (workspace.find(doc.id) === doc) doc.scheduleInlineValidation()
  }

  // XML handed over from the anonymization page (in-memory only).
  const anonymizeHandoff = useAnonymizeHandoff()

  async function consumeAnonymizeHandoff() {
    const xmlText = anonymizeHandoff.consume()
    if (!xmlText) return
    await openSource(xmlText, 'anonymized')
  }

  const xmlLibrary = useXmlLibrary({
    onLoadDocument: openSource, beginOpen: workspace.beginOpen, selectPersonal, current: currentUser,
  })
  const categoryDocuments = ref({})
  const loadingCategory = ref(null)

  const canSaveLibraryDocument = computed(
    () => !!xml.xmlText.value?.trim(),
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
    const doc = activeDocument.value
    if (!doc) return
    const revision = doc.documentRevision.value
    const current = () => currentUser() && activeDocument.value === doc && doc.documentRevision.value === revision
    const xmlText = doc.getEditorXmlText()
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
      if (!current()) return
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
      if (!current()) return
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
  let closing = false
  let savingAll = false

  async function handleLibrarySave(asCopy = false, doc = activeDocument.value, stopOnError = false) {
    if (saving.value || !doc?.getEditorXmlText().trim() || !currentUser()) return false
    const revision = doc.documentRevision.value
    const allowed = () => currentUser() && workspace.find(doc.id) === doc
    const record = doc.personalRecord.value
    doc.xmlEditorRef.value?.pushUndoStop()
    const snapshot = doc.getEditorXmlText()
    saving.value = true
    try {
      const saved = await xmlLibrary.saveCurrentDocument({
        name: (doc.documentName.value || doc.rootElement.value || 'document').replace(/\.xml$/i, '').replaceAll(':', '-'),
        schemaId: schema.schemaId.value,
        xmlText: snapshot,
        record,
        asCopy,
        stopOnError,
        allowed,
        findOpenRecord(name) {
          const other = findPersonal(name)
          return other && other !== doc ? () => workspace.select(other.id) : null
        },
      })
      if (!saved || !allowed()) return false
      const owner = findPersonal(saved.name)
      if (owner && owner !== doc) {
        documentDialogs.value?.notify('Запись сохранена. Документ уже связан с другой открытой вкладкой.')
        return false
      }
      return doc.applySavedRecord(revision, saved, snapshot)
    } catch (error) {
      if (allowed()) documentDialogs.value?.notify(error.message)
      return false
    } finally {
      saving.value = false
    }
  }

  async function saveAllDocuments() {
    if (saving.value || closing || savingAll) return
    savingAll = true
    try {
      const targets = documents.filter(doc => doc.xmlDirty.value || !doc.personalRecord.value)
      for (const doc of targets) {
        if (doc.getEditorXmlText().trim() && !await handleLibrarySave(false, doc, true)) return
      }
    } finally {
      savingAll = false
    }
  }

  async function requestClose(ids, logout = false) {
    if (saving.value || closing || savingAll) return false
    closing = true
    const targets = ids.map(workspace.find).filter(Boolean)
    const revisions = targets.map(doc => doc.documentRevision.value)
    const valid = () => currentUser() && (!logout || documents.length === targets.length) &&
      targets.every(doc => workspace.find(doc.id) === doc)
    try {
      const allowed = await confirmDocumentClose(
        targets, doc => handleLibrarySave(false, doc, true),
        logout ? 'Выйти из аккаунта' : targets.length === 1 ? 'Закрыть вкладку' : 'Закрыть вкладки',
        valid,
      )
      if (!allowed) return false
      if (!valid() || targets.some((doc, index) => doc.documentRevision.value !== revisions[index])) {
        documentDialogs.value?.notify('Состояние документов изменилось. Повторите закрытие.')
        return false
      }
      if (logout) {
        exiting = true
        workspace.remove(ids, { keepEmpty: false })
        logoutNotice.value = await drafts.clear() ? '' : 'Не удалось удалить локальные черновики при выходе.'
      } else {
        workspace.remove(ids)
        await drafts.flush()
      }
      return true
    } finally {
      closing = false
    }
  }

  async function canReplace(doc, confirm, ...args) {
    if (saving.value || closing || savingAll || !doc || doc.filling.value) return false
    return await confirm(doc, () => handleLibrarySave(false, doc), ...args) &&
      currentUser() && workspace.find(doc.id) === doc && !doc.filling.value
  }

  function warnBeforeUnload(event) {
    if (!documents.some(doc => doc.xmlDirty.value)) return
    event.preventDefault()
    event.returnValue = true
  }

  const guard = async () => {
    await initializing
    return requestClose(documents.map(doc => doc.id), true)
  }
  logoutGuard.value = guard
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
  let sharedEditorDocument = null

  function openSharePersonalDialog(name) {
    shareDialogMode.value = 'personal'
    shareDialogDocumentName.value = name
    shareDialogError.value = ''
    shareDialogOpen.value = true
  }

  function openShareInlineDialog() {
    sharedEditorDocument = activeDocument.value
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
        if (!sharedEditorDocument || workspace.find(sharedEditorDocument.id) !== sharedEditorDocument) {
          shareDialogError.value = 'Вкладка документа уже закрыта.'
          return
        }
        const xmlText = sharedEditorDocument.getEditorXmlText()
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

  watch([xml.documentRevision, schema.schemaId], resetGitPushFeedback, { flush: 'sync' })

  const elementCountLabel = computed(() => formatElements(schema.dtdMeta.value.elementCount))

  async function onDtdUploaded(result) {
    await schema.applyDtdUpload(result)
    if (documents.some(doc => doc.isHybridStrategy.value)) await mapping.refreshMappingPresets()
    dtdCollapsed.value = true
    for (const doc of documents) {
      if (!schema.elements.value.includes(doc.rootElement.value)) doc.rootElement.value = ''
      doc.scheduleInlineValidation()
    }
  }

  async function onEditorClear(reset = false) {
    const doc = activeDocument.value
    if (!doc || doc.filling.value) return
    if (await canReplace(doc, allowReplacement, reset ? 'Сбросить генератор' : 'Очистить документ', reset)) {
      if (reset) clearAllDatalistState()
      await doc.onEditorClear(reset)
    }
  }

  async function refreshConnectionAliases() {
    const aliases = await getConfigAliases().catch(() => null)
    if (!aliases) return

    mapping.dbAliases.value = aliases.databases || []
    mapping.llmAliases.value = aliases.llm || []
    mapping.defaultLlmAlias.value = aliases.default_llm || ''

    const available = mapping.llmAliases.value
    for (const doc of documents) {
      if (!available.includes(doc.llmAlias.value)) doc.llmAlias.value = mapping.defaultLlmAlias.value || available[0] || ''
    }
    return aliases
  }

  async function refreshTreePresets() {
    treePresets.value = await listPresets().catch(() => [])
  }

  async function initialize() {
    const snapshotPromise = drafts.restore()
    void refreshTreePresets()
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

    const [aliases, snapshot] = await Promise.all([aliasesPromise, snapshotPromise])
    if (!currentUser()) return

    if (snapshot?.documents.length) {
      const byId = new Map(snapshot.documents.map(entry => [entry.id, entry.data]))
      const restored = []
      for (const id of new Set(snapshot.order)) {
        const draft = decodeDocumentDraft(byId.get(id), sharedSchema, aliases)
        if (!draft) continue
        const doc = workspace.create(draft, { id, activate: false })
        if (draft.wasFilling) doc.error.value = 'Заполнение было прервано. Восстановлен исходный XML.'
        if (draft.removedConnection) doc.error.value += (doc.error.value ? ' ' : '') + 'Выберите доступные подключения.'
        doc.scheduleInlineValidation()
        restored.push(doc)
      }
      if (restored.length) {
        workspace.select(workspace.find(snapshot.activeId)?.id ?? restored[0].id)
        workspace.remove([initialDocument.id])
      }
      if (restored.length !== snapshot.order.length) documentDialogs.value?.notify('Часть локальных черновиков не удалось восстановить.')
    }
    workspaceReady.value = true
    drafts.start()

    if (isActive()) await consumeAnonymizeHandoff()

    await Promise.all([xmlLibrary.refreshSharedCategories(), xmlLibrary.refreshPersonalDocuments()])
  }

  onMounted(() => { initializing = initialize() })

  watch(isActive, active => {
    if (!active || !workspaceReady.value) return
    refreshConnectionAliases()
    void refreshTreePresets()
    xmlLibrary.refreshSharedCategories()
    xmlLibrary.refreshPersonalDocuments()
    void consumeAnonymizeHandoff()
  })

  onBeforeUnmount(() => {
    disposed = true
    if (logoutGuard.value === guard) logoutGuard.value = null
    window.removeEventListener('beforeunload', warnBeforeUnload)
    workspace.remove(documents.map(doc => doc.id), { keepEmpty: false })
    drafts.dispose()
    clearAllDatalistState()
  })

  return {
    generatorRef,
    ...layout,
    leftTabs,
    elementCountLabel,
    generationHistory,
    historyMaxEntries,
    removeHistoryEntry,
    clearGenerationHistory,
    onDtdUploaded,
    libraryActiveScope: xmlLibrary.activeScope,
    sharedCategories: xmlLibrary.sharedCategories,
    personalDocuments: xmlLibrary.personalDocuments,
    personalFolders: xmlLibrary.personalFolders,
    syncStatus: xmlLibrary.syncStatus,
    librarySyncing: xmlLibrary.syncing,
    libraryLoading: xmlLibrary.loading,
    openingDocuments: xmlLibrary.openingCount,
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
    ...sharedSchema,
    ...connections,
    ...selected,
    ...workspace,
    compareBlock: xmlLibrary.compareBlock,
    runCompare() {
      if (!xmlLibrary.compareBlock.value) return activeDocument.value?.runCompare()
    },
    workspaceReady,
    draftWarning: drafts.warning,
    draftSaved: drafts.savedCurrent,
    documentTabs,
    documentCommand,
    renameDocument,
    xmlEditorRef,
    onEditorContentChange(text, id) {
      const doc = workspace.find(id)
      if (doc?.filling.value) xmlEditorRef.value?.setValue(doc.xmlText.value, id)
      else doc?.onEditorContentChange(text)
    },
    onEditorViewState(id, state) {
      const doc = workspace.find(id)
      if (doc) doc.viewState.value = state
    },
    onDocumentPaste(text, id) {
      const doc = workspace.find(id)
      if (doc && !doc.filling.value) void doc.onDocumentPaste(text)
    },
    onEditorClear,
    saving,
    async generate() {
      const doc = activeDocument.value
      if (doc?.canGenerate.value && await canReplace(doc, allowGeneration)) await doc.generate()
    },
    restoreFromHistory: entry => entry?.xml_text && openSource(entry.xml_text, 'history', { name: entry.root_element }),
    beginImport: workspace.beginOpen,
    onXmlFileImported: (file, reservation) => openSource(file.text, 'import', { name: file.fileName }, reservation),
  }
}
