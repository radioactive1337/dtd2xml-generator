import { computed, ref, shallowRef, watch } from 'vue'
import { newWorkspaceId } from '../../utils/workspaceId'

const DATABASE = 'xml-generator-workspaces'
const FORMAT = 1
const DELAY = 1000

export function decodeDocumentDraft(data, schema, aliases) {
  if (!data || typeof data.xmlText !== 'string') return null
  const text = value => typeof value === 'string' ? value : ''
  const strings = value => Array.isArray(value) ? value.filter(item => typeof item === 'string') : []
  const rootElement = text(data.rootElement)
  const schemaChanged = schema.schemaId.value && (
    data.schemaId !== schema.schemaId.value || data.schemaUpdatedAt !== schema.dtdMeta.value.updatedAt
  )
  const compatibleRoot = !schema.schemaId.value || schema.elements.value.includes(rootElement)
  const available = (name, list) => list == null || !name || list.includes(name)
  const sqlMappings = Array.isArray(data.sqlMappings) ? data.sqlMappings.filter(m => m && typeof m === 'object') : []
  const removedConnection = !available(data.llmAlias, aliases?.llm)
    || sqlMappings.some(m => !available(m.db_alias, aliases?.databases))
  const record = data.personalRecord
  return {
    xmlText: data.xmlText,
    xmlDirty: data.xmlDirty === true,
    unchangedBuild: data.unchangedBuild === true,
    savedXml: typeof data.savedXml === 'string' ? data.savedXml : null,
    source: text(data.source) || 'empty',
    documentName: text(data.documentName),
    tabNumber: Number.isSafeInteger(data.tabNumber) && data.tabNumber > 0 ? data.tabNumber : undefined,
    label: text(data.label),
    pinned: data.pinned === true,
    viewState: data.viewState?.cursorState && data.viewState?.viewState ? data.viewState : null,
    personalRecord: record && typeof record.name === 'string' && record.name ? record : null,
    rootElement: compatibleRoot ? rootElement : '',
    mode: ['minimal', 'maximal', 'custom'].includes(data.mode) ? data.mode : 'minimal',
    repeatCount: Number.isInteger(data.repeatCount) && data.repeatCount >= 1 ? data.repeatCount : 1,
    repeatOverrides: compatibleRoot && !schemaChanged && data.repeatOverrides && typeof data.repeatOverrides === 'object'
      ? Object.fromEntries(Object.entries(data.repeatOverrides).filter(([, count]) => Number.isInteger(count) && count >= 0)) : {},
    customPaths: compatibleRoot ? strings(data.customPaths) : [],
    expandedPaths: compatibleRoot ? strings(data.expandedPaths) : [],
    fillStrategy: text(data.fillStrategy) || 'ai',
    autoValidateAfterFill: typeof data.autoValidateAfterFill === 'boolean' ? data.autoValidateAfterFill : undefined,
    preserveFilled: typeof data.preserveFilled === 'boolean' ? data.preserveFilled : undefined,
    activeTab: text(data.activeTab),
    // An unset alias inherits the current default. A removed alias needs an explicit choice.
    llmAlias: available(data.llmAlias, aliases?.llm) ? text(data.llmAlias) || undefined : '',
    mappingPresetName: text(data.mappingPresetName),
    selectedMappingPresetNames: strings(data.selectedMappingPresetNames),
    sqlMappings: sqlMappings.map(m => ({
      target_element: text(m.target_element), target_path: text(m.target_path), query: text(m.query),
      db_alias: available(m.db_alias, aliases?.databases) ? text(m.db_alias) : '',
      fields: Array.isArray(m.fields) ? m.fields.filter(Boolean).map(f => ({
        db_col: text(f.db_col), xml_attr: text(f.xml_attr),
      })) : [],
      _presetSource: text(m._presetSource) || null,
    })),
    wasFilling: data.wasFilling === true,
    removedConnection,
  }
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('IndexedDB unavailable')); return }
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('workspaces')
      request.result.createObjectStore('documents')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('IndexedDB upgrade blocked'))
  })
}

function transaction(db, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['workspaces', 'documents'], mode)
    let result
    const setResult = value => { result = value }
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(tx.error || new Error('Workspace transaction aborted'))
    try {
      action(tx.objectStore('workspaces'), tx.objectStore('documents'), setResult)
    } catch (error) {
      tx.abort()
      reject(error)
    }
  })
}

function readWorkspace(db, owner) {
  return transaction(db, 'readwrite', (workspaces, documents, done) => {
    const read = workspaces.get(owner)
    read.onsuccess = () => {
      const meta = read.result || { epoch: newWorkspaceId(), format: FORMAT, order: [] }
      if (!read.result) workspaces.put(meta, owner)
      const result = { ...meta, documents: [] }
      done(result)
      if (meta.format !== FORMAT || !Array.isArray(meta.order)) return
      for (const id of new Set(meta.order.filter(id => typeof id === 'string'))) {
        const doc = documents.get([owner, id])
        doc.onsuccess = () => { if (doc.result) result.documents.push({ id, data: doc.result }) }
      }
    }
  })
}

function writeWorkspace(db, owner, epoch, order, activeId, snapshot, written) {
  return transaction(db, 'readwrite', (workspaces, documents, done) => {
    const read = workspaces.get(owner)
    read.onsuccess = () => {
      const stored = read.result
      if (stored?.epoch !== epoch) { done(false); return }
      const previous = Array.isArray(stored.order) ? stored.order : []
      for (const id of previous) {
        if (!order.includes(id)) documents.delete([owner, id])
      }
      for (const [id, data] of snapshot) {
        if (written.get(id) !== data || !previous.includes(id)) documents.put(data, [owner, id])
      }
      workspaces.put({ epoch, format: FORMAT, order, activeId }, owner)
      done(true)
    }
  })
}

async function eraseWorkspace(db, owner) {
  await transaction(db, 'readwrite', (workspaces, documents) => {
    const cursor = documents.openKeyCursor(IDBKeyRange.bound([owner], [owner, []]))
    cursor.onsuccess = () => {
      const row = cursor.result
      if (!row) return
      documents.delete(row.primaryKey)
      row.continue()
    }
    // The epoch invalidates writers from other windows of the signed-out account.
    workspaces.put({ epoch: newWorkspaceId(), format: FORMAT, order: [] }, owner)
  })
}

export async function clearStoredWorkspace(owner) {
  if (!owner) return true
  let connection
  try {
    connection = await openDatabase()
    await eraseWorkspace(connection, owner)
    return true
  } catch {
    return false
  } finally {
    connection?.close()
  }
}

export function useWorkspaceDrafts(owner, workspace) {
  const warning = ref('')
  let connection = null
  let epoch
  let stopped = false
  let watching = null
  let saving = Promise.resolve()
  let metadataTimer
  const docWatches = new Map()
  const written = shallowRef(new Map())
  const savedCurrent = computed(() => {
    const doc = workspace.activeDocument.value
    // Each computed draft has a new identity after an edit, even during a pending write.
    return !!doc && !warning.value && !!doc.draft.value.xmlText &&
      written.value.get(doc.id) === doc.draft.value
  })

  async function restore() {
    if (!owner) return
    try {
      connection = await openDatabase()
      if (stopped) { connection.close(); return }
      const snapshot = await readWorkspace(connection, owner)
      epoch = snapshot.epoch
      if (snapshot.format !== FORMAT) {
        warning.value = 'Версия локальных черновиков не поддерживается.'
        epoch = undefined
        return
      }
      return snapshot
    } catch {
      warnUnavailable()
    }
  }

  function warnUnavailable() {
    warning.value = 'Не удалось сохранить или прочитать локальные черновики. Сохраните нужные документы в библиотеку.'
  }

  function flush() {
    if (stopped || !epoch || !connection) return saving
    saving = saving.then(async () => {
      if (stopped || !epoch) return
      const order = workspace.documents.map(doc => doc.id)
      const activeId = workspace.activeId.value
      const snapshot = new Map(workspace.documents.map(doc => [doc.id, doc.draft.value]))
      const saved = await writeWorkspace(connection, owner, epoch, order, activeId, snapshot, written.value)
      if (stopped) return
      if (!saved) {
        epoch = undefined
        warning.value = 'Черновики удалены при выходе в другом окне. Сохраните нужные документы в библиотеку.'
        return
      }
      written.value = snapshot
      if (warning.value.startsWith('Не удалось')) warning.value = ''
    }).catch(warnUnavailable)
    return saving
  }

  function start() {
    if (stopped || !epoch) return
    watching = watch(
      () => [workspace.documents.map(doc => doc.id), workspace.activeId.value],
      ([ids]) => {
        for (const [id, entry] of docWatches) {
          if (ids.includes(id)) continue
          clearTimeout(entry.timer)
          entry.stop()
          docWatches.delete(id)
        }
        for (const doc of workspace.documents) {
          if (docWatches.has(doc.id)) continue
          const entry = {}
          entry.stop = watch(doc.draft, () => {
            clearTimeout(entry.timer)
            entry.timer = setTimeout(flush, DELAY)
          })
          docWatches.set(doc.id, entry)
        }
        clearTimeout(metadataTimer)
        metadataTimer = setTimeout(flush, DELAY)
      },
      { immediate: true },
    )
  }

  function stop() {
    stopped = true
    written.value = new Map()
    watching?.()
    clearTimeout(metadataTimer)
    for (const entry of docWatches.values()) {
      clearTimeout(entry.timer)
      entry.stop()
    }
    docWatches.clear()
  }

  async function clear() {
    stop()
    if (!owner) return true
    try {
      await saving
      connection ||= await openDatabase()
      await eraseWorkspace(connection, owner)
      return true
    } catch {
      return false
    } finally {
      connection?.close()
    }
  }

  function dispose() {
    stop()
    void saving.finally(() => connection?.close())
  }

  return { warning, savedCurrent, restore, start, flush, clear, dispose }
}
