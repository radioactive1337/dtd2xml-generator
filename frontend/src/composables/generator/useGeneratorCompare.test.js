import { ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { analyzeStructure } from '../../api/xmlCompare'
import { useGeneratorCompare } from './useGeneratorCompare'

vi.mock('../../api/xmlCompare', () => ({ analyzeStructure: vi.fn() }))

it('clears only the comparison on failure and allows a retry', async () => {
  const xml = ref('<PayDoc/>')
  const a = useGeneratorCompare({
    schemaId: ref('main'), documentRevision: ref(0), xmlEditorRef: ref(null),
    getEditorXmlText: () => xml.value,
  })
  const report = { unique_paths: ['/PayDoc'] }
  analyzeStructure.mockResolvedValue(report)
  await a.runCompare()
  for (const message of ['Reference XML library is not configured', 'Unauthorized', 'Network Error', 'Unexpected']) {
    analyzeStructure.mockRejectedValueOnce(new Error(message))
    await a.runCompare()
    expect(a.compareError.value).toBe(message.startsWith('Reference')
      ? 'Эталоны недоступны. Подключите Git в «Настройках», затем откройте «Библиотека» → «Эталоны» и нажмите «Обновить из Git».' : message)
    expect(a.compareReport.value).toBeNull()
    expect(xml.value).toBe('<PayDoc/>')
    await a.runCompare()
    expect(a.compareReport.value).toEqual(report)
    expect(a.compareError.value).toBe('')
  }
})
