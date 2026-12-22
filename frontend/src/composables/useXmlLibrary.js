import { ref, computed } from 'vue'
import {
  deletePersonalDocument,
  getSharedStatus,
  createPersonalFolder,
  deletePersonalFolder,
  listPersonalDocuments,
  listPersonalFolders,
  listSharedCategories,
  listSharedDocuments,
  loadPersonalDocument,
  loadSharedDocument,
  movePersonalDocument,
  pushDocumentToGit,
  renamePersonalFolder,
  savePersonalDocument,
  updatePersonalDocument,
  shareDocument,
  syncSharedLibrary,
} from '../api/xmlLibrary'
import { referencesMissing } from '../utils/referenceLibrary'
import { documentDialogs } from './documentDialogs'
import { REFERENCE_LIBRARY_MISSING, translateApiError } from '../utils/apiErrors'

export function useXmlLibrary({ onLoadDocument, beginOpen, selectPersonal, current = () => true } = {}) {
  const selectedScope = ref(null)
  const sharedCategories = ref([])
  const sharedDocuments = ref([])
  const personalDocuments = ref([])
  const personalFolders = ref([])
  const selectedCategory = ref(null)
  const syncing = ref(false)
  const gitPushing = ref(false)
  const syncStatus = ref(null)
  const sharedError = ref('')
  const personalError = ref('')
  const sharedLoading = ref(false)
  // A click on the already selected tab is also an explicit choice during loading.
  const activeScope = computed({
    get: () => selectedScope.value ?? (referencesMissing(syncStatus.value) ? 'personal' : 'shared'),
    set: scope => { selectedScope.value = scope },
  })
  const compareBlock = computed(() => {
    if (sharedLoading.value && !syncStatus.value) return 'Проверяем доступность эталонов…'
    return referencesMissing(syncStatus.value) ? REFERENCE_LIBRARY_MISSING : ''
  })
  const personalLoading = ref(false)
  const loading = computed(() => activeScope.value === 'shared' ? sharedLoading.value : personalLoading.value)
  const libraryError = computed(() => activeScope.value === 'shared' ? sharedError.value : personalError.value)
  let sharedSequence = 0

  async function refreshSharedCategories() {
    const seq = ++sharedSequence
    sharedError.value = ''
    sharedLoading.value = true
    try {
      const status = await getSharedStatus()
      if (seq !== sharedSequence) return
      syncStatus.value = status
      const categories = status.enabled && status.configured ? await listSharedCategories() : []
      if (seq === sharedSequence) sharedCategories.value = categories
    } catch (err) {
      if (seq !== sharedSequence) return
      sharedError.value = 'Не удалось загрузить эталоны. ' + translateApiError(err.message)
      sharedCategories.value = []
      syncStatus.value = null
    } finally {
      if (seq === sharedSequence) sharedLoading.value = false
    }
  }

  async function loadCategoryDocuments(category) {
    selectedCategory.value = category
    try {
      const docs = await listSharedDocuments(category)
      if (selectedCategory.value === category) sharedDocuments.value = docs
      return docs
    } catch (err) {
      sharedError.value = 'Не удалось загрузить категорию. ' + translateApiError(err.message)
      return []
    }
  }

  async function syncFromGit() {
    if (syncing.value) return
    sharedError.value = ''
    syncing.value = true
    try {
      const result = await syncSharedLibrary()
      syncStatus.value = {
        ...syncStatus.value,
        enabled: true,
        configured: true,
        last_sync: result.synced_at,
        commit_sha: result.commit_sha,
        message: result.message,
      }
      await refreshSharedCategories()
      if (selectedCategory.value) {
        await loadCategoryDocuments(selectedCategory.value)
      }
      return result
    } catch (err) {
      sharedError.value = translateApiError(err?.response?.data?.detail || err?.message || String(err))
      throw err
    } finally {
      syncing.value = false
    }
  }

  async function pushToGit({
    rootElement,
    filename,
    xmlText,
    schemaId,
    commitMessage = '',
    acknowledgeWarnings = false,
  }) {
    if (gitPushing.value) return
    sharedError.value = ''
    gitPushing.value = true
    try {
      const result = await pushDocumentToGit({
        root_element: rootElement,
        filename,
        xml_text: xmlText,
        schema_id: schemaId,
        commit_message: commitMessage.trim() || null,
        acknowledge_warnings: acknowledgeWarnings,
      })
      if (result.status === 'ok') {
        await refreshSharedCategories()
        if (selectedCategory.value) {
          await loadCategoryDocuments(selectedCategory.value)
        }
      }
      return result
    } finally {
      gitPushing.value = false
    }
  }

  let personalSequence = 0
  async function reloadPersonalLibrary() {
    const seq = ++personalSequence
    const [docs, folders] = await Promise.all([
      listPersonalDocuments(),
      listPersonalFolders(),
    ])
    if (seq !== personalSequence) return
    personalDocuments.value = docs
    personalFolders.value = folders
  }

  async function refreshPersonalDocuments() {
    personalError.value = ''
    personalLoading.value = true
    try {
      await reloadPersonalLibrary()
    } catch (err) {
      personalError.value = translateApiError(err?.response?.data?.detail || err?.message || String(err))
      personalDocuments.value = []
      personalFolders.value = []
    } finally {
      personalLoading.value = false
    }
  }

  function reportLibraryError(err) {
    personalError.value = translateApiError(err?.response?.data?.detail || err?.message || String(err))
  }

  async function createFolder(name) {
    personalError.value = ''
    try {
      personalFolders.value = await createPersonalFolder(name)
    } catch (err) {
      reportLibraryError(err)
      throw err
    }
  }

  async function renameFolder(name, nextName) {
    personalError.value = ''
    try {
      await renamePersonalFolder(name, nextName)
      await reloadPersonalLibrary()
    } catch (err) {
      reportLibraryError(err)
      throw err
    }
  }

  async function removeFolder(name) {
    personalError.value = ''
    try {
      await deletePersonalFolder(name)
      await reloadPersonalLibrary()
    } catch (err) {
      reportLibraryError(err)
      throw err
    }
  }

  async function moveDocumentToFolder(name, folder) {
    personalError.value = ''
    try {
      await movePersonalDocument(name, folder)
      await reloadPersonalLibrary()
    } catch (err) {
      reportLibraryError(err)
      throw err
    }
  }

  const openingPersonal = new Map()
  const openingCount = ref(0)

  async function openDocument(origin, request) {
    const reservation = beginOpen?.()
    const loadError = origin === 'shared' ? sharedError : personalError
    loadError.value = ''
    openingCount.value++
    try {
      const doc = await request()
      if (current()) await loadIntoEditor(doc.xml_text, origin, doc, reservation)
      return doc
    } catch (error) {
      if (current()) loadError.value = error.message
    } finally {
      openingCount.value--
      reservation?.release()
    }
  }

  function openSharedDocument(category, docId) {
    return openDocument('shared', () => loadSharedDocument(category, docId))
  }

  function openPersonalDocument(name) {
    if (selectPersonal?.(name)) return Promise.resolve()
    if (openingPersonal.has(name)) return openingPersonal.get(name)
    const pending = openDocument('personal', () => loadPersonalDocument(name)).finally(() => openingPersonal.delete(name))
    openingPersonal.set(name, pending)
    return pending
  }

  async function saveCurrentDocument({
    name, schemaId, xmlText, description = '', record = null, asCopy = false, allowed = () => true,
    findOpenRecord = () => null, stopOnError = false,
  }) {
    const dialogs = documentDialogs.value
    const meta = personalDocuments.value.find(d => d.name === record?.name) || record
    async function write(fields, replace, expectedVersion) {
      if (!allowed()) throw new Error('Результат изменился. Повторите проверку.')
      const openRecord = findOpenRecord(fields.name)
      if (openRecord) {
        const error = new Error('Документ уже открыт в другой вкладке')
        error.openRecord = openRecord
        throw error
      }
      const payload = {
        category: 'free-document', schema_id: schemaId || '', ...fields, xml_text: xmlText,
      }
      return replace ? updatePersonalDocument(payload.name, payload, expectedVersion) : savePersonalDocument(payload)
    }

    let saved
    let error = ''
    let versionConflict = null
    if (meta && !asCopy) {
      try {
        const { xml_text, content_version, ...fields } = meta
        saved = await write(fields, true, record.content_version ?? undefined)
      } catch (e) {
        const detail = e.response?.data?.detail
        if (detail?.code === 'document_version_conflict') versionConflict = detail
        else if (e.response?.status === 404) error = 'Документ удалён. Сохраните его как новый.'
        else if (stopOnError) throw e
        else error = e.message
      }
    }
    if (!saved) {
      const choice = versionConflict && await dialogs.open({
        versionConflict, action: 'Сохранить документ', write,
        stopOnError, fields: { ...meta, name: versionConflict.name, folder: versionConflict.folder },
      })
      if (versionConflict && !choice) return false
      saved = choice && choice !== 'save-as' ? choice : await dialogs.open({
        name: meta?.name || name, description: meta?.description || description,
        folder: meta?.folder || '', folders: personalFolders.value, error, write, stopOnError,
      })
    }
    if (!saved) return false
    if (!allowed()) return false
    dialogs.notify('Сохранено в библиотеку · ' + saved.name)
    reloadPersonalLibrary().catch(() => {
      dialogs.notify('Документ сохранён. Не удалось обновить список документов.')
    })
    return saved
  }

  async function removePersonalDocument(name) {
    await deletePersonalDocument(name)
    await refreshPersonalDocuments()
  }

  async function sharePersonalDocument(name, recipientUsername, message = '') {
    const result = await shareDocument({
      recipient_username: recipientUsername.trim(),
      source_document_name: name,
      message: message.trim(),
    })
    return result
  }

  async function shareCurrentDocument({
    name,
    schemaId,
    xmlText,
    description = '',
    recipientUsername,
    message = '',
  }) {
    const result = await shareDocument({
      recipient_username: recipientUsername.trim(),
      message: message.trim(),
      document: {
        name: name.trim(),
        schema_id: schemaId || '',
        category: 'free-document',
        description: description.trim(),
        xml_text: xmlText,
      },
    })
    return result
  }

  async function loadIntoEditor(xmlText, origin, doc, reservation) {
    if (onLoadDocument) {
      await onLoadDocument(xmlText, origin, doc, reservation)
    }
  }

  return {
    activeScope,
    sharedCategories,
    sharedDocuments,
    personalDocuments,
    personalFolders,
    selectedCategory,
    syncing,
    gitPushing,
    syncStatus,
    compareBlock,
    libraryError,
    personalError,
    loading,
    openingCount,
    refreshSharedCategories,
    loadCategoryDocuments,
    syncFromGit,
    pushToGit,
    refreshPersonalDocuments,
    openSharedDocument,
    openPersonalDocument,
    saveCurrentDocument,
    removePersonalDocument,
    createFolder,
    renameFolder,
    removeFolder,
    moveDocumentToFolder,
    sharePersonalDocument,
    shareCurrentDocument,
    loadIntoEditor,
  }
}
