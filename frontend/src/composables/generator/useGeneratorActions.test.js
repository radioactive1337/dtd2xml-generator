import { decodeDocumentDraft } from './workspaceDrafts'
import { generateXml } from '../../api/generate'
import { validateXml } from '../../api/validate'
import { analyzeStructure, explainStructure } from '../../api/xmlCompare'
import { useGeneratorCompare } from './useGeneratorCompare'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { fillXmlStream } from '../../api/fill'
import { useGeneratorActions } from './useGeneratorActions'
import { useGeneratorXml } from './useGeneratorXml'
import { useGeneratorDocument } from './useGeneratorDocument'
import { useSharedGeneratorSchema } from './useGeneratorSchema'
import { useSharedGeneratorMapping } from './useGeneratorMapping'
import { allowGeneration, allowReplacement, documentDialogs } from '../documentDialogs'

vi.mock('../../api/generate', () => ({ generateXml: vi.fn() }))
vi.mock('../../api/validate', () => ({ validateXml: vi.fn() }))
vi.mock('../../api/xmlCompare', () => ({ analyzeStructure: vi.fn(), explainStructure: vi.fn() }))
vi.mock('../../api/fill', () => ({ fillXmlStream: vi.fn() }))
vi.mock('../../api/dtd', () => ({
  getElementTree: vi.fn().mockResolvedValue({ content_model: { kind: 'EMPTY' } }),
  listElements: vi.fn().mockResolvedValue([]),
  clearElementTreeCache: vi.fn(),
}))

const cleanups = []
afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose()
  documentDialogs.value = null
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

function documentContext() {
  const sharedSchema = useSharedGeneratorSchema()
  sharedSchema.schemaId.value = 'synthetic'
  sharedSchema.elements.value = ['doc', 'other']
  return {
    sharedSchema, connections: useSharedGeneratorMapping(), treePresets: ref([]),
    dtdCollapsed: ref(false), addHistoryEntry: vi.fn(),
  }
}

it('preserves the single document flow through generation, editing, validation, clear and reset', async () => {
  const a = useGeneratorDocument(documentContext(), { rootElement: 'doc', autoValidateAfterFill: false })
  cleanups.push(a.dispose, () => { documentDialogs.value = null })
  generateXml.mockResolvedValue({ xml_text: '<doc/>', node_count: 1 })
  await a.generate()
  a.onEditorContentChange('<doc key="manual"/>')
  fillXmlStream.mockResolvedValue({ xml_text: '<doc key="filled"/>' })
  await a.fill()
  expect(fillXmlStream.mock.calls[0][0].xml_text).toBe('<doc key="manual"/>')
  validateXml.mockResolvedValue({ valid: true })
  await a.validate()
  expect(a.validationResult.value.valid).toBe(true)
  documentDialogs.value = { open: vi.fn().mockResolvedValue('cancel') }
  expect(await allowReplacement(a, vi.fn(), 'Заменить XML')).toBe(false)
  expect(a.xmlText.value).toBe('<doc key="filled"/>')
  await a.onEditorClear()
  expect(a.xmlText.value).toBe('')
  expect(a.rootElement.value).toBe('doc')
  a.onEditorContentChange('<doc key="keep"/>')
  await a.onEditorClear(true)
  expect(a.xmlText.value).toBe('<doc key="keep"/>')
  expect(a.xmlDirty.value).toBe(true)
  expect(a.rootElement.value).toBe('')
  expect(a.mode.value).toBe('minimal')
})

it.each([false, true])('resets settings without rewriting the personal XML or its draft (dirty: %s)', async dirty => {
  const record = { name: 'PayDoc', content_version: 'original' }
  const doc = useGeneratorDocument(documentContext(), {
    xmlText: '<doc/>', source: 'personal', documentName: record.name, personalRecord: record,
    rootElement: 'doc', mode: 'maximal', repeatCount: 4, preserveFilled: false,
  })
  cleanups.push(doc.dispose)
  if (dirty) doc.onEditorContentChange('<doc id="edited"/>')
  const revision = doc.documentRevision.value
  const text = doc.xmlText.value
  const setValue = vi.fn()
  doc.xmlEditorRef.value = { setValue }
  doc.sqlMappings.value.push({ target_element: 'doc', fields: [] })

  await doc.onEditorClear(true)

  expect(setValue).not.toHaveBeenCalled()
  expect(doc.documentRevision.value).toBe(revision)
  expect(doc.draft.value).toMatchObject({
    xmlText: text, xmlDirty: dirty, source: 'personal', documentName: record.name, personalRecord: record,
    rootElement: '', mode: 'minimal', repeatCount: 1, sqlMappings: [], preserveFilled: true,
  })
})

it('keeps build settings and mappings separate for two identically named documents', async () => {
  const context = documentContext()
  const a = useGeneratorDocument(context, { documentName: 'one.xml' })
  const b = useGeneratorDocument(context, { documentName: 'one.xml', rootElement: 'other' })
  cleanups.push(a.dispose, b.dispose)
  expect(a.id).not.toBe(b.id)
  a.rootElement.value = 'doc'
  a.mode.value = 'maximal'
  a.repeatCount.value = 5
  a.sqlMappings.value.push({ target_element: 'doc', fields: [{ db_col: 'ID', xml_attr: 'id' }] })
  await b.onEditorClear(true)
  expect(a.rootElement.value).toBe('doc')
  expect(a.repeatCount.value).toBe(5)
  expect(a.sqlMappings.value[0].fields[0].db_col).toBe('ID')
  expect(b.sqlMappings.value).toEqual([])
})

it('routes reverse-order stream responses to their original documents even with identical XML', async () => {
  const a = tab('<doc/>')
  const b = tab('<doc/>')
  const streams = []
  fillXmlStream.mockImplementation((_, onProgress, { signal }) => new Promise(resolve => {
    streams.push({ resolve, onProgress, signal })
  }))
  const first = a.fill()
  const second = b.fill()
  streams[1].onProgress({ percent: 35 })
  expect(a.fillPercent.value).toBe(0)
  expect(b.fillPercent.value).toBe(35)
  streams[1].resolve({ xml_text: '<doc id="b"/>' })
  await second
  expect(a.filling.value).toBe(true)
  streams[0].resolve({ xml_text: '<doc id="a"/>' })
  await first
  expect(a.xmlText.value).toBe('<doc id="a"/>')
  expect(b.xmlText.value).toBe('<doc id="b"/>')
})

it('rejects late streams after cancellation, restart, schema change and disposal', async () => {
  const doc = tab('<doc/>')
  const streams = []
  fillXmlStream.mockImplementation((_, progress, { signal }) => new Promise(resolve => streams.push({ signal, resolve })))
  const cancelled = doc.fill()
  doc.cancelFill()
  expect(streams[0].signal.aborted).toBe(true)
  expect(doc.filling.value).toBe(false)
  const restarted = doc.fill()
  streams[0].resolve({ xml_text: '<old/>' })
  await cancelled
  expect(doc.filling.value).toBe(true)
  doc.schemaId.value = 'new-schema'
  streams[1].resolve({ xml_text: '<old-schema/>' })
  await restarted
  const closed = doc.fill()
  doc.dispose()
  streams[2].resolve({ xml_text: '<closed/>' })
  await closed
  expect(doc.xmlText.value).toBe('<doc/>')
})

it('tracks undo and redo against each saved text without rolling back response guards', () => {
  const a = tab('')
  const b = tab('')
  a.onEditorContentChange('<Header/>')
  const revision = a.documentRevision.value
  expect(a.markSaved(revision, { name: 'Header' })).toBe(true)
  b.onEditorContentChange('<Body/>')
  a.onEditorContentChange('<Header/> ')
  expect(a.xmlDirty.value).toBe(true)
  a.onEditorContentChange('<Header/>')
  expect(a.xmlDirty.value).toBe(false)
  expect(b.xmlDirty.value).toBe(true)
  a.onEditorContentChange('<Header/> ')
  expect(a.xmlDirty.value).toBe(true)
  expect(a.documentRevision.value).toBe(revision + 3)
})

it('uses the submitted text when a save finishes after further edits', () => {
  const a = tab('')
  a.onEditorContentChange('<A/>')
  const revision = a.documentRevision.value
  a.onEditorContentChange('<B/>')
  expect(a.applySavedRecord(revision, { name: 'Header' }, '<A/>')).toBe(false)
  expect(a.xmlDirty.value).toBe(true)
  expect(a.xmlText.value).toBe('<B/>')
  a.onEditorContentChange('<A/>')
  expect(a.xmlDirty.value).toBe(false)
})

it('restores the saved text independently of model history and protects legacy dirty drafts', async () => {
  const context = documentContext()
  const original = useGeneratorDocument(context, { xmlText: '<Header/>' })
  cleanups.push(original.dispose)
  await original.setProgrammaticXml('<Header/> ', { dirty: true, origin: 'filled' })
  const restore = data => {
    const doc = useGeneratorDocument(context, decodeDocumentDraft(data, context.sharedSchema))
    cleanups.push(doc.dispose)
    return doc
  }
  const restored = restore(original.draft.value)
  expect(restored.xmlDirty.value).toBe(true)
  restored.onEditorContentChange('<Header/>')
  expect(restored.xmlDirty.value).toBe(false)
  const legacy = restore({ xmlText: '<Header/> ', xmlDirty: true })
  legacy.onEditorContentChange('')
  expect(legacy.xmlDirty.value).toBe(true)
})

it('rebuilds unchanged XML on Structure, but still confirms clearing it', async () => {
  const doc = useGeneratorDocument(documentContext(), { rootElement: 'doc', activeTab: 'structure' })
  cleanups.push(doc.dispose)
  const open = vi.fn().mockResolvedValue(false)
  documentDialogs.value = { open }
  for (const count of [1, 2, 3]) {
    doc.mode.value = count === 1 ? 'minimal' : 'maximal'
    doc.repeatCount.value = count
    generateXml.mockResolvedValueOnce({ xml_text: '<doc>' + '<item/>'.repeat(count) + '</doc>' })
    expect(await allowGeneration(doc, vi.fn())).toBe(true)
    await doc.generate()
    expect(doc.activeTab.value).toBe('structure')
    expect(doc.xmlDirty.value).toBe(true)
  }
  expect(open).not.toHaveBeenCalled()
  expect(await allowReplacement(doc, vi.fn(), '�������� ��������')).toBe(false)
  expect(open).toHaveBeenCalledOnce()
})

it('preserves edits on cancel or failed save and recognizes Undo to the latest build', async () => {
  const doc = tab('')
  generateXml.mockResolvedValue({ xml_text: '<doc/>' })
  await doc.generate()
  doc.onEditorContentChange('<doc/> ')
  const open = vi.fn().mockResolvedValueOnce(false).mockResolvedValue('save')
  const save = vi.fn().mockResolvedValue(false)
  documentDialogs.value = { open }
  expect(await allowGeneration(doc, save)).toBe(false)
  expect(await allowGeneration(doc, save)).toBe(false)
  expect(save).toHaveBeenCalledOnce()
  expect(doc.xmlText.value).toBe('<doc/> ')
  doc.onEditorContentChange('<doc/>')
  expect(await allowGeneration(doc, save)).toBe(true)
  expect(doc.xmlDirty.value).toBe(true)
  doc.onEditorContentChange('<doc/> ')
  expect(doc.needsGenerationConfirmation.value).toBe(true)
})

it('protects pasted, filled and imported XML independently of library dirty state', async () => {
  const doc = tab('')
  generateXml.mockResolvedValue({ xml_text: '<doc/>' })
  await doc.generate()
  doc.schemaId.value = ''
  await doc.onDocumentPaste('<pasted/>')
  expect(doc.needsGenerationConfirmation.value).toBe(true)
  doc.onEditorContentChange('<doc/>')
  await doc.setProgrammaticXml('<filled/>', { origin: 'filled', dirty: true })
  expect(doc.needsGenerationConfirmation.value).toBe(true)
  doc.onEditorContentChange('<doc/>')
  expect(doc.needsGenerationConfirmation.value).toBe(false)
  await doc.setProgrammaticXml('<doc/>', { origin: 'import' })
  expect(doc.xmlDirty.value).toBe(false)
  expect(doc.needsGenerationConfirmation.value).toBe(true)
  await doc.onEditorClear()
  expect(doc.needsGenerationConfirmation.value).toBe(false)
})

it('restores only explicitly unchanged builds and protects edited or legacy drafts', async () => {
  const context = documentContext()
  const doc = useGeneratorDocument(context, { rootElement: 'doc' })
  cleanups.push(doc.dispose)
  function needsConfirmation(data) {
    const restored = useGeneratorDocument(context, decodeDocumentDraft(data, context.sharedSchema))
    cleanups.push(restored.dispose)
    return restored.needsGenerationConfirmation.value
  }
  generateXml.mockResolvedValue({ xml_text: '<doc/>' })
  await doc.generate()
  expect(needsConfirmation(doc.draft.value)).toBe(false)
  doc.onEditorContentChange('<doc id="manual"/>')
  expect(needsConfirmation(doc.draft.value)).toBe(true)
  expect(needsConfirmation({ xmlText: '<doc/>', source: 'generated', xmlDirty: true })).toBe(true)
})
