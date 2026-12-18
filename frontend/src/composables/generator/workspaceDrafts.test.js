import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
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
