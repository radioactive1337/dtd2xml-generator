import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api/xmlLibrary'
import { useXmlLibrary } from './useXmlLibrary'

vi.mock('../api/xmlLibrary')
afterEach(() => vi.resetAllMocks())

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
