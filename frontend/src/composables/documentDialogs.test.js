import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { allowReplacement, confirmDocumentClose, documentDialogs } from './documentDialogs'
import { useXmlLibrary } from './useXmlLibrary'
import * as api from '../api/xmlLibrary'

vi.mock('../api/xmlLibrary')
afterEach(() => {
  documentDialogs.value = null
  vi.resetAllMocks()
})

it('only proceeds on discard or a successful save of the same version', async () => {
  const xml = { xmlText: ref('a'), documentRevision: ref(1), xmlDirty: ref(true) }
  const open = vi.fn()
  const save = vi.fn()
  documentDialogs.value = { open }
  const check = () => allowReplacement(xml, save, 'Заменить')
  open.mockResolvedValueOnce(false)
  expect(await check()).toBe(false)
  expect(save).not.toHaveBeenCalled()
  open.mockResolvedValueOnce('discard').mockResolvedValue('save')
  expect(await check()).toBe(true)
  save.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  expect(await check()).toBe(false)
  expect(await check()).toBe(true)
  save.mockImplementation(() => ++xml.documentRevision.value)
  expect(await check()).toBe(false)
})

it('confirms a settings reset without asking to save or discard XML edits', async () => {
  const xml = { xmlDirty: ref(true), xmlText: ref('<doc/>'), documentRevision: ref(1) }
  const open = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce('reset')
  const save = vi.fn()
  documentDialogs.value = { open }
  const reset = () => allowReplacement(xml, save, 'Сбросить генератор', true)
  expect(await reset()).toBe(false)
  expect(await reset()).toBe(true)
  expect(open).toHaveBeenCalledWith({ action: 'Сбросить генератор', reset: true })
  expect(save).not.toHaveBeenCalled()
  expect(xml.xmlDirty.value).toBe(true)
})

it('updates with metadata and separates a refresh failure from a successful save', async () => {
  const record = { name: 'one', folder: 'a', description: 'test', xml_text: 'old' }
  const notify = vi.fn()
  documentDialogs.value = { notify }
  api.updatePersonalDocument.mockImplementation(async (_, doc) => doc)
  api.listPersonalDocuments.mockRejectedValue(new Error('offline'))
  const saved = await useXmlLibrary().saveCurrentDocument({ record, xmlText: 'new' })
  expect(saved).toMatchObject({ ...record, xml_text: 'new' })
  expect(api.savePersonalDocument).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('обновить')))
})

it('creates copies only after submission and uses PUT on explicit replacement', async () => {
  const open = vi.fn()
  documentDialogs.value = { open, notify: vi.fn() }
  const library = useXmlLibrary()
  open.mockResolvedValueOnce(false)
  expect(await library.saveCurrentDocument({ name: 'new', xmlText: 'text' })).toBe(false)
  expect(api.savePersonalDocument).not.toHaveBeenCalled()
  const { write } = open.mock.calls[0][0]
  await write({ name: 'new' }, false)
  expect(api.savePersonalDocument).toHaveBeenCalledOnce()
  expect(api.updatePersonalDocument).not.toHaveBeenCalled()
  await write({ name: 'new' }, true)
  expect(api.updatePersonalDocument).toHaveBeenCalledWith('new', expect.objectContaining({ xml_text: 'text' }), undefined)
})

function openDocument(id, { dirty = true, filling = false } = {}) {
  return {
    id, label: ref(id), documentName: ref(''), documentRevision: ref(1),
    xmlDirty: ref(dirty), filling: ref(filling), getEditorXmlText: () => '<xml/>',
  }
}

it('retains the group when the second selected write fails', async () => {
  const [a, b, c] = ['a', 'b', 'c'].map(id => openDocument(id))
  const save = vi.fn(async doc => {
    if (doc === b) return false
    doc.xmlDirty.value = false
    return true
  })
  documentDialogs.value = { open: vi.fn().mockResolvedValue({ selected: ['a', 'b'] }) }
  expect(await confirmDocumentClose([a, b, c], save, 'Выйти из аккаунта')).toBe(false)
  expect(save.mock.calls.map(([doc]) => doc.id)).toEqual(['a', 'b'])
  expect([a, b, c].map(doc => doc.xmlDirty.value)).toEqual([false, true, true])
})

it('keeps ongoing fills on cancellation and rejects a late result before closing', async () => {
  const a = openDocument('a', { dirty: false, filling: true })
  const save = vi.fn()
  const open = vi.fn().mockResolvedValueOnce(false).mockImplementationOnce(async () => {
    a.documentRevision.value++
    return { selected: [] }
  })
  documentDialogs.value = { open, notify: vi.fn() }
  expect(await confirmDocumentClose([a], save, 'Закрыть')).toBe(false)
  expect(a.filling.value).toBe(true)
  expect(await confirmDocumentClose([a], save, 'Закрыть')).toBe(false)
  expect(save).not.toHaveBeenCalled()
})

it('holds the original content version and uses the version shown for explicit replacement', async () => {
  const record = { name: 'one', content_version: 'old' }
  api.updatePersonalDocument.mockRejectedValueOnce({
    response: { status: 409, data: { detail: {
      code: 'document_version_conflict', name: 'one', content_version: 'current',
    } } },
  }).mockResolvedValueOnce({ name: 'one', content_version: 'saved' })
  documentDialogs.value = {
    open: vi.fn(options => options.write(options.fields, true, options.versionConflict.content_version)),
    notify: vi.fn(),
  }
  expect(await useXmlLibrary().saveCurrentDocument({ record, xmlText: '<draft/>' })).toMatchObject({ content_version: 'saved' })
  expect(api.updatePersonalDocument.mock.calls.map(([, body, version]) => [body.xml_text, version]))
    .toEqual([['<draft/>', 'old'], ['<draft/>', 'current']])
})
