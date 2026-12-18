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
import { documentDialogs } from './documentDialogs'
import { translateApiError } from '../utils/apiErrors'

export function useXmlLibrary({ onLoadDocument } = {}) {
  const activeScope = ref('shared')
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

  let openSequence = 0

  async function openDocument(origin, request) {
    const seq = ++openSequence
    const loadError = origin === 'shared' ? sharedError : personalError
    loadError.value = ''
    try {
      const doc = await request
      if (seq === openSequence) await loadIntoEditor(doc.xml_text, origin, doc)
      return doc
    } catch (error) {
      if (seq === openSequence) loadError.value = error.message
    }
  }

  function openSharedDocument(category, docId) {
    return openDocument('shared', loadSharedDocument(category, docId))
  }

  function openPersonalDocument(name) {
    return openDocument('personal', loadPersonalDocument(name))
  }

  async function saveCurrentDocument({
    name, schemaId, xmlText, description = '', record = null, asCopy = false, allowed = () => true,
  }) {
    const dialogs = documentDialogs.value
    const meta = personalDocuments.value.find(d => d.name === record?.name) || record
    async function write(fields, replace) {
      if (!allowed()) throw new Error('Результат изменился. Повторите проверку.')
      const payload = {
        category: 'free-document', schema_id: schemaId || '', ...fields, xml_text: xmlText,
      }
      return replace ? updatePersonalDocument(payload.name, payload) : savePersonalDocument(payload)
    }

    let saved
    let error = ''
    if (meta && !asCopy) {
      try {
        saved = await write(meta, true)
      } catch (e) {
        error = e.response?.status === 404
          ? 'Документ удалён. Сохраните его как новый.'
          : e.message
      }
    }
    if (!saved) {
      saved = await dialogs.open({
        name: meta?.name || name, description: meta?.description || description,
        folder: meta?.folder || '', folders: personalFolders.value, error, write,
      })
    }
    if (!saved) return false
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

  async function loadIntoEditor(xmlText, origin, doc) {
    if (onLoadDocument) {
      await onLoadDocument(xmlText, origin, doc)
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
    libraryError,
    personalError,
    loading,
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
