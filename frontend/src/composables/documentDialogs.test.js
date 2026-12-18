import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { allowReplacement, documentDialogs } from './documentDialogs'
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
  expect(api.updatePersonalDocument).toHaveBeenCalledWith('new', expect.objectContaining({ xml_text: 'text' }))
})
