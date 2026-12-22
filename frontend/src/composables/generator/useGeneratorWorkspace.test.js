import { expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useSharedGeneratorMapping } from './useGeneratorMapping'
import { useSharedGeneratorSchema } from './useGeneratorSchema'
import { confirmDocumentClose, documentDialogs } from '../documentDialogs'
import { decodeDocumentDraft } from './workspaceDrafts'
import { useGeneratorWorkspace } from './useGeneratorWorkspace'

vi.mock('../../api/dtd', () => ({
  getElementTree: vi.fn().mockResolvedValue({ content_model: { kind: 'EMPTY' } }),
}))

it('keeps stable model addresses when switching, duplicating and closing documents', () => {
  const scope = effectScope()
  const host = { getValue: vi.fn(), setValue: vi.fn() }
  try {
    const workspace = scope.run(() => useGeneratorWorkspace({
      sharedSchema: useSharedGeneratorSchema(), connections: useSharedGeneratorMapping(),
      dtdCollapsed: ref(false), treePresets: ref([]), addHistoryEntry: vi.fn(),
    }, ref(host)))
    const a = workspace.create({ xmlText: '<a/>', sqlMappings: [{ fields: [{ xml_attr: 'old' }] }] })
    host.getValue.mockReturnValueOnce('<live/>')
    const b = workspace.duplicate(a.id)
    expect(host.getValue).toHaveBeenCalledWith(a.id)
    expect(b.xmlText.value).toBe('<live/>')
    expect(b.xmlDirty.value).toBe(true)
    expect(b.personalRecord.value).toBeNull()
    b.sqlMappings.value[0].fields[0].xml_attr = 'new'
    expect(a.sqlMappings.value[0].fields[0].xml_attr).toBe('old')
    workspace.select(a.id)
    expect(workspace.activeDocument.value).toBe(a)
    workspace.remove([b.id])
    a.xmlEditorRef.value.setValue('<updated/>')
    expect(host.setValue).toHaveBeenCalledWith('<updated/>', a.id)
    expect(workspace.activeDocument.value).toBe(a)
  } finally {
    scope.stop()
  }
})

it('reuses only a pristine target and preserves independently reserved loading results', async () => {
  const scope = effectScope()
  try {
    const schema = useSharedGeneratorSchema()
    const workspace = scope.run(() => useGeneratorWorkspace({
      sharedSchema: schema, connections: useSharedGeneratorMapping(), dtdCollapsed: ref(false),
      treePresets: ref([]), addHistoryEntry: vi.fn(),
    }, ref(null)))
    const blank = workspace.create()
    schema.schemaId.value = 'loaded-dtd'
    schema.schemaRevision.value++
    await Promise.resolve()
    const first = workspace.beginOpen()
    const second = workspace.beginOpen()
    const b = second.finish()
    expect(b).not.toBe(blank)
    expect(first.finish()).toBe(blank)
    expect(workspace.activeDocument.value).toBe(b)
    workspace.select(blank.id)
    const third = workspace.beginOpen()
    blank.rootElement.value = 'Configured'
    expect(third.finish()).not.toBe(blank)
    expect(blank.rootElement.value).toBe('Configured')
  } finally {
    scope.stop()
  }
})

function createWorkspace() {
  const sharedSchema = useSharedGeneratorSchema()
  return {
    sharedSchema,
    workspace: useGeneratorWorkspace({
      sharedSchema, connections: useSharedGeneratorMapping(),
      dtdCollapsed: ref(false), treePresets: ref([]), addHistoryEntry: vi.fn(),
    }, ref(null)),
  }
}

it('keeps tab numbers and duplicate suffixes across moves and draft restoration', async () => {
  const scope = effectScope()
  try {
    const { workspace } = scope.run(createWorkspace)
    const a = workspace.create()
    const b = workspace.create()
    const names = ws => ws.documents.map(doc => doc.displayName.value)
    expect(names(workspace)).toEqual(['Без имени-1', 'Без имени-2'])
    await a.onDocumentPaste('<Name/>')
    await b.onDocumentPaste('<?xml version="1.0"?><Header/>')
    const copy = workspace.duplicate(b.id)
    expect(names(workspace)).toEqual(['Name', 'Header', 'Header (2)'])
    workspace.move(copy.id, a.id)
    workspace.create()
    expect(names(workspace)).toEqual(['Header (2)', 'Name', 'Header', 'Без имени-4'])
    const restored = scope.run(createWorkspace)
    for (const doc of workspace.documents) {
      restored.workspace.create(decodeDocumentDraft(doc.draft.value, restored.sharedSchema), { id: doc.id })
    }
    expect(names(restored.workspace)).toEqual(names(workspace))
    expect(restored.workspace.create().displayName.value).toBe('Без имени-5')
    const open = vi.fn().mockResolvedValue(false)
    documentDialogs.value = { open }
    expect(await confirmDocumentClose([copy, a], vi.fn(), 'Закрыть')).toBe(false)
    expect(open.mock.calls[0][0].documents.map(doc => doc.label)).toEqual(['Header (2)', 'Name'])
  } finally {
    documentDialogs.value = null
    scope.stop()
  }
})

it('preserves explicit labels, filenames and library bindings when deriving names', async () => {
  const scope = effectScope()
  try {
    const { workspace } = scope.run(createWorkspace)
    const a = workspace.create({ xmlText: '<Header/>' })
    const record = { name: 'Header', content_version: '1' }
    const saved = workspace.create({ documentName: record.name, personalRecord: record })
    const file = workspace.create()
    await file.setProgrammaticXml('<Header/>', { origin: 'import', name: 'test.xml' })
    expect(file.displayName.value).toBe('test.xml')
    expect(saved.displayName.value).toBe('Header')
    expect(a.displayName.value).toBe('Header (2)')
    expect(a.documentName.value).toBe('')
    saved.label.value = 'Мой документ'
    saved.onEditorContentChange('<Other/>')
    expect(saved.displayName.value).toBe('Мой документ')
    expect(saved.draft.value.label).toBe('Мой документ')
    expect(saved.documentName.value).toBe('Header')
    expect(saved.personalRecord.value).toEqual(record)
    expect(a.displayName.value).toBe('Header')
  } finally {
    scope.stop()
  }
})
