import { expect, it, vi } from 'vitest'
import { ref, shallowRef } from 'vue'
import { decodeDocumentDraft, useWorkspaceDrafts } from './workspaceDrafts'

const schema = {
  schemaId: ref('current'), elements: ref(['PayDoc']), dtdMeta: ref({ updatedAt: 'today' }),
}

it('restores large drafts and the original record version while dropping removed connections', () => {
  const xmlText = '<PayDoc>' + 'т'.repeat(270000) + '</PayDoc>'
  const draft = decodeDocumentDraft({
    xmlText, xmlDirty: true, rootElement: 'PayDoc', schemaId: 'old', wasFilling: true,
    repeatOverrides: { 'PayDoc.Line': 5 },
    personalRecord: { name: 'one', content_version: 'saved-original' },
    llmAlias: 'removed', sqlMappings: [{ query: 'SELECT 1', db_alias: 'removed' }],
  }, schema, { llm: ['available'], databases: ['database'] })
  expect(draft.xmlText).toBe(xmlText)
  expect(draft.personalRecord.content_version).toBe('saved-original')
  expect(draft.sqlMappings).toMatchObject([{ query: 'SELECT 1', db_alias: '' }])
  expect(draft).toMatchObject({
    xmlDirty: true, repeatOverrides: {}, llmAlias: '', removedConnection: true, wasFilling: true,
  })
  expect(decodeDocumentDraft({ xmlText: 2 }, schema)).toBeNull()
})

it('allows a new model default for an unset alias but not for a removed connection', () => {
  const restore = llmAlias => decodeDocumentDraft({ xmlText: '<a/>', llmAlias }, schema, { llm: ['demo'] })
  expect(restore('').llmAlias).toBeUndefined()
  expect(restore('demo').llmAlias).toBe('demo')
  expect(restore('old')).toMatchObject({ llmAlias: '', removedConnection: true })
})

it('confirms only the active snapshot after commit and clears success on failure', async () => {
  let tx
  const store = {
    put: vi.fn(),
    get() {
      const read = { result: { epoch: 'one', format: 1, order: [] } }
      queueMicrotask(() => read.onsuccess())
      return read
    },
  }
  const db = { close: vi.fn(), transaction: () => (tx = { objectStore: () => store }) }
  const open = { result: db }
  vi.stubGlobal('indexedDB', { open: () => open })
  const a = { id: 'a', draft: shallowRef({ xmlText: '<a/>' }) }
  const b = { id: 'b', draft: shallowRef({ xmlText: '<b/>' }) }
  const activeDocument = shallowRef(a)
  const drafts = useWorkspaceDrafts('account', { documents: [a, b], activeId: ref('a'), activeDocument })
  async function complete(promise, fail = false) {
    await Promise.resolve()
    await Promise.resolve()
    if (fail) tx.onabort()
    else tx.oncomplete()
    await promise
  }
  try {
    const restoring = drafts.restore()
    open.onsuccess()
    await complete(restoring)
    const pending = drafts.flush()
    await Promise.resolve()
    expect(drafts.savedCurrent.value).toBe(false)
    activeDocument.value = b
    b.draft.value = { xmlText: '<edited/>' }
    await complete(pending)
    expect(drafts.savedCurrent.value).toBe(false)
    activeDocument.value = a
    expect(drafts.savedCurrent.value).toBe(true)
    a.draft.value = { xmlText: '<changed/>' }
    expect(drafts.savedCurrent.value).toBe(false)
    await complete(drafts.flush())
    expect(drafts.savedCurrent.value).toBe(true)
    await complete(drafts.flush(), true)
    expect(drafts.savedCurrent.value).toBe(false)
    await complete(drafts.flush())
    expect(drafts.savedCurrent.value).toBe(true)
  } finally {
    drafts.dispose()
    vi.unstubAllGlobals()
  }
})

it('reports unavailable local storage and leaves the workspace usable', async () => {
  vi.stubGlobal('indexedDB', undefined)
  try {
    const workspace = { documents: [], activeId: ref('') }
    const drafts = useWorkspaceDrafts('account', workspace)
    expect(await drafts.restore()).toBeUndefined()
    expect(drafts.warning.value).toContain('локальные черновики')
    drafts.start()
    await drafts.flush()
    expect(await drafts.clear()).toBe(false)
    drafts.dispose()
  } finally {
    vi.unstubAllGlobals()
  }
})
