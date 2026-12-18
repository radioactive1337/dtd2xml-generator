import { generateXml } from '../../api/generate'
import { validateXml } from '../../api/validate'
import { analyzeStructure, explainStructure } from '../../api/xmlCompare'
import { useGeneratorCompare } from './useGeneratorCompare'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { fillXmlStream } from '../../api/fill'
import { useGeneratorActions } from './useGeneratorActions'
import { useGeneratorXml } from './useGeneratorXml'

vi.mock('../../api/generate', () => ({ generateXml: vi.fn() }))
vi.mock('../../api/validate', () => ({ validateXml: vi.fn() }))
vi.mock('../../api/xmlCompare', () => ({ analyzeStructure: vi.fn(), explainStructure: vi.fn() }))
vi.mock('../../api/fill', () => ({ fillXmlStream: vi.fn() }))

const cleanups = []
afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose()
  vi.resetAllMocks()
})

function tab(text) {
  const scope = effectScope()
  return scope.run(() => {
    const state = {
      elements: ref(['doc']), repeatCount: ref(1), repeatOverrides: ref({}), schemaId: ref('same-schema'),
      mode: ref('minimal'), rootElement: ref('doc'),
      generating: ref(false), filling: ref(false), validating: ref(false),
      fillStrategy: ref('ai'), llmAlias: ref(''), preserveFilled: ref(true),
      error: ref(''), isHybridStrategy: ref(false), autoValidateAfterFill: ref(false),
      addHistoryEntry: vi.fn(),
    }
    const xml = useGeneratorXml(state)
    xml.xmlText.value = text
    const actions = useGeneratorActions({ ...state, ...xml })
    cleanups.push(() => {
      actions.dispose()
      xml.dispose()
      scope.stop()
    })
    return { ...state, ...xml, ...actions, ...useGeneratorCompare({ ...state, ...xml }) }
  })
}

it('sends each tab’s live XML on every fill without staging even when clean', async () => {
  const a = tab('<a/>')
  const b = tab('<b/>')
  fillXmlStream.mockImplementation(async ({ xml_text }) => ({ xml_text }))
  await Promise.all([a.fill(), b.fill()])
  a.xmlEditorRef.value = { getValue: () => '<live/>' }
  await a.fill()
  expect(fillXmlStream.mock.calls.map(([r]) => r.xml_text)).toEqual(['<a/>', '<b/>', '<live/>'])
  expect(a.xmlText.value).toBe('<live/>')
  expect(b.xmlText.value).toBe('<b/>')
  expect(a.addHistoryEntry).toHaveBeenCalledTimes(2)
})

it('does not fall back to a cached document for an empty editor', async () => {
  const a = tab('<previous/>')
  a.xmlEditorRef.value = { getValue: () => '   ' }
  await a.fill()
  expect(fillXmlStream).not.toHaveBeenCalled()
  expect(a.error.value).toBeTruthy()
})

it('rejects late replies even after returning to identical text', async () => {
  const a = tab('<a/>')
  let finish
  fillXmlStream.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const pending = a.fill()
  a.onEditorContentChange('<b/>')
  await a.setProgrammaticXml('<a/>')
  expect(fillXmlStream.mock.calls[0][2].signal.aborted).toBe(true)
  finish({ xml_text: '<late/>' })
  await pending
  expect(a.xmlText.value).toBe('<a/>')
  expect(a.addHistoryEntry).not.toHaveBeenCalled()
  expect(a.filling.value).toBe(false)
})

it('requires a confirmed DTD element and never treats generation as validation', async () => {
  const a = tab('')
  a.rootElement.value = 'do'
  await a.generate()
  expect(generateXml).not.toHaveBeenCalled()
  a.rootElement.value = 'doc'
  generateXml.mockResolvedValue({ xml_text: '<doc/>', node_count: 6 })
  await a.generate()
  expect(a.validationStatus.value).toBe('Сгенерировано')
  a.validationResult.value = { valid: true }
  a.fillWarnings.value = ['old']
  a.onEditorContentChange('<a/>')
  expect(a.buildInfo.value).toBeNull()
  expect(a.fillWarnings.value).toEqual([])
  expect(a.validationStatus.value).toBe('Не проверено')
})

it('only applies the newest validation for this revision and schema', async () => {
  const a = tab('<a/>')
  let finish
  validateXml.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  for (const change of [
    () => { a.onEditorContentChange('<b/>'); a.onEditorContentChange('<a/>') },
    () => { a.schemaId.value = 'next'; a.schemaId.value = 'same-schema' },
    async () => { validateXml.mockResolvedValueOnce({ valid: false }); await a.validate() },
    () => a.onEditorClear(),
  ]) {
    const pending = a.validate()
    expect(a.validating.value).toBe(true)
    await change()
    finish({ valid: true })
    await pending
    expect(a.validationResult.value?.valid).not.toBe(true)
    expect(a.validating.value).toBe(false)
  }
})

it('drops pending comparisons and explanations on edits', async () => {
  const a = tab('<a/>')
  let finish
  analyzeStructure.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = a.runCompare()
  a.onEditorContentChange('<b/>')
  finish({ unique_paths: ['/a'] })
  await pending
  expect(a.compareReport.value).toBeNull()
  analyzeStructure.mockResolvedValue({ unique_paths: ['/b'] })
  await a.runCompare()
  explainStructure.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const explanation = a.runExplain()
  a.schemaId.value = 'another'
  finish({ explanation: 'late' })
  await explanation
  expect(a.aiExplanation.value).toBe('')
  expect(a.compareReport.value).toBeNull()
})

it('does not mark edits saved when a personal record is opened or an old save finishes', async () => {
  const a = tab('')
  await a.setProgrammaticXml('old', { origin: 'personal', record: { name: 'one' } })
  expect(a.xmlDirty.value).toBe(false)
  const revision = a.documentRevision.value
  a.onEditorContentChange('new')
  expect(a.markSaved(revision, { name: 'other' })).toBe(false)
  expect(a.xmlDirty.value).toBe(true)
  expect(a.personalRecord.value.name).toBe('one')
})

it('keeps the personal save target through fill and clears it on document clear', async () => {
  const a = tab('')
  await a.setProgrammaticXml('<doc/>', { origin: 'personal', name: 'doc', record: { name: 'doc' } })
  fillXmlStream.mockResolvedValue({ xml_text: '<doc id="1"/>' })
  await a.fill()
  expect(a.personalRecord.value.name).toBe('doc')
  expect(a.xmlDirty.value).toBe(true)
  await a.onEditorClear()
  expect(a.personalRecord.value).toBeNull()
  expect(a.xmlDirty.value).toBe(false)
  expect(a.rootElement.value).toBe('doc')
})

it('distinguishes a validation service failure from invalid XML', async () => {
  const a = tab('<doc/>')
  validateXml.mockRejectedValueOnce(new Error('offline'))
  await a.validate()
  expect(a.validationStatus.value).toBe('Сбой проверки')
  expect(a.validationResult.value).toBeNull()
  validateXml.mockResolvedValueOnce({ valid: false, errors: [{ message: 'DTD error: parse' }] })
  await a.validate()
  expect(a.validationStatus.value).toBe('Сбой проверки')
})
