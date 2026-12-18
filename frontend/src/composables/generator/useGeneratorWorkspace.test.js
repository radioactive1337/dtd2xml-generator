import { expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useSharedGeneratorMapping } from './useGeneratorMapping'
import { useSharedGeneratorSchema } from './useGeneratorSchema'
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
