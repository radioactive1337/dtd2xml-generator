import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api/xmlLibrary'
import { useXmlLibrary } from './useXmlLibrary'

vi.mock('../api/xmlLibrary')
afterEach(() => vi.resetAllMocks())

it.each([
  [false, null, 'personal'],
  [false, 'shared', 'shared'],
  [true, null, 'shared'],
  [true, 'personal', 'personal'],
])('resolves the library scope after loading (configured=%s, choice=%s)', async (configured, choice, expected) => {
  const library = useXmlLibrary()
  let finish
  api.getSharedStatus.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  api.listSharedCategories.mockResolvedValue([])
  const pending = library.refreshSharedCategories()
  expect(library.activeScope.value).toBe('shared')
  expect(library.loading.value).toBe(true)
  if (choice) library.activeScope.value = choice
  finish({ enabled: configured, configured, git_auth_required: true, git_configured: false })
  await pending
  expect(library.activeScope.value).toBe(expected)
  if (choice) {
    api.getSharedStatus.mockResolvedValue({ enabled: configured, configured })
    await library.refreshSharedCategories()
    expect(library.activeScope.value).toBe(choice)
  }
})

it('blocks comparison only while checking or when references are confirmed missing', async () => {
  const library = useXmlLibrary()
  for (const status of [{ enabled: false }, { enabled: true, configured: false }]) {
    api.getSharedStatus.mockResolvedValue(status)
    await library.refreshSharedCategories()
    expect(library.compareBlock.value).toContain('Подключите Git')
  }
  api.getSharedStatus.mockResolvedValue({ enabled: true, configured: false, git_configured: true })
  await library.refreshSharedCategories()
  expect(library.compareBlock.value).toContain('Обновить из Git')
  expect(library.compareBlock.value).not.toContain('Подключите Git')
  api.getSharedStatus.mockRejectedValue(new Error('offline'))
  await library.refreshSharedCategories()
  expect(library.compareBlock.value).toBe('')
  api.getSharedStatus.mockResolvedValue({ enabled: true, configured: true, git_auth_required: true, git_configured: false })
  api.listSharedCategories.mockResolvedValue([])
  const pending = library.refreshSharedCategories()
  expect(library.compareBlock.value).toContain('Проверяем')
  await pending
  expect(library.compareBlock.value).toBe('')
})

it('keeps reference errors independent of personal documents', async () => {
  const library = useXmlLibrary()
  api.getSharedStatus.mockRejectedValue(new Error('offline'))
  api.listPersonalDocuments.mockResolvedValue([{ name: 'document' }])
  api.listPersonalFolders.mockResolvedValue([])
  await Promise.all([library.refreshSharedCategories(), library.refreshPersonalDocuments()])
  expect(library.libraryError.value).toContain('эталоны')
  library.activeScope.value = 'personal'
  expect(library.libraryError.value).toBe('')
  expect(library.personalDocuments.value).toHaveLength(1)
})

it('does not request a missing catalog or replace an error with an empty state', async () => {
  const library = useXmlLibrary()
  api.getSharedStatus.mockResolvedValue({ enabled: true, configured: false })
  await library.refreshSharedCategories()
  expect(api.listSharedCategories).not.toHaveBeenCalled()
  expect(library.libraryError.value).toBe('')
  api.getSharedStatus.mockResolvedValue({ enabled: true, configured: true })
  api.listSharedCategories.mockRejectedValue(new Error('offline'))
  await library.refreshSharedCategories()
  expect(library.libraryError.value).toBeTruthy()
})

it('opens different records in reverse response order and coalesces repeated clicks', async () => {
  let resolveFirst
  const onLoadDocument = vi.fn()
  const library = useXmlLibrary({ onLoadDocument })
  api.loadPersonalDocument.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve }))
    .mockResolvedValueOnce({ name: 'B', xml_text: '<b/>' })
  const pending = library.openPersonalDocument('A')
  expect(library.openPersonalDocument('A')).toBe(pending)
  await library.openPersonalDocument('B')
  resolveFirst({ name: 'A', xml_text: '<a/>' })
  await pending
  expect(api.loadPersonalDocument.mock.calls).toEqual([['A'], ['B']])
  expect(onLoadDocument.mock.calls.map(([text]) => text)).toEqual(['<b/>', '<a/>'])
})
