import { computed, effectScope, onScopeDispose, ref, watch } from 'vue'
import { usesDbFill } from '../../utils/fillStrategies'
import { newWorkspaceId } from '../../utils/workspaceId'
import { useDtdTree } from '../useDtdTree'
import { useGeneratorTabs } from './useGeneratorTabs'
import { useGeneratorMapping } from './useGeneratorMapping'
import { useGeneratorSchema } from './useGeneratorSchema'
import { useGeneratorXml } from './useGeneratorXml'
import { useGeneratorActions } from './useGeneratorActions'
import { useGeneratorCompare } from './useGeneratorCompare'

export const documentSettingKeys = [
  'rootElement', 'mode', 'repeatCount', 'repeatOverrides', 'customPaths', 'fillStrategy',
  'llmAlias', 'sqlMappings', 'selectedMappingPresetNames', 'mappingPresetName',
  'autoValidateAfterFill', 'preserveFilled', 'activeTab',
]

export function useGeneratorDocument(context, initial = {}, id = newWorkspaceId()) {
  const scope = effectScope()
  return scope.run(() => {
    const state = createDocument(context, initial)
    return { ...state, id, dispose: () => scope.stop() }
  })
}

function createDocument({ sharedSchema, connections, dtdCollapsed, addHistoryEntry, treePresets }, initial) {
  const error = ref('')
  const fillStrategy = ref(initial.fillStrategy ?? 'ai')
  const structureKey = ref(0)
  const label = ref(initial.label ?? '')
  const pinned = ref(initial.pinned ?? false)
  const viewState = ref(initial.viewState ?? null)
  const generating = ref(false)
  const filling = ref(false)
  const validating = ref(false)
  const isHybridStrategy = computed(() => usesDbFill(fillStrategy.value))
  const schema = { ...sharedSchema, ...useGeneratorSchema(sharedSchema, initial) }
  const tree = useDtdTree({
    get schemaId() { return schema.schemaId.value },
    get schemaRevision() { return schema.schemaRevision.value },
    get rootElement() { return schema.rootElement.value },
    get enabled() { return schema.mode.value === 'custom' },
  }, (event, value) => {
    if (event === 'update:paths') schema.customPaths.value = value
    else schema.rootElement.value = value
  }, treePresets, initial)

  const xml = useGeneratorXml({
    schemaId: schema.schemaId,
    schemaRevision: schema.schemaRevision,
    elements: schema.elements,
    rootElement: schema.rootElement,
    mode: schema.mode,
    dtdElementPaths: schema.dtdElementPaths,
    tree,
    initial,
    generating,
    filling,
    dtdCollapsed,
  })

  const mapping = useGeneratorMapping({
    schemaId: schema.schemaId,
    schemaRevision: schema.schemaRevision,
    documentRevision: xml.documentRevision,
    elements: schema.elements,
    connections,
    initial,
    isHybridStrategy,
    fillStrategy,
  })

  const tabs = useGeneratorTabs({
    hasMappingBlockers: mapping.hasMappingBlockers,
    hasLlmBlocker: mapping.hasLlmBlocker,
    isHybridStrategy,
    sqlMappings: mapping.sqlMappings,
    validationResult: xml.validationResult,
    buildInfo: xml.buildInfo,
    xmlSyncHint: xml.xmlSyncHint,
    fillStrategy,
    initial,
  })
  const configured = ref(Boolean(
    initial.rootElement || initial.sqlMappings?.length || initial.mode && initial.mode !== 'minimal'
    || initial.repeatCount > 1 || initial.fillStrategy && initial.fillStrategy !== 'ai',
  ))
  watch(() => JSON.stringify([
    schema.rootElement.value, schema.mode.value, schema.repeatCount.value, schema.repeatOverrides.value,
    schema.customPaths.value, fillStrategy.value, mapping.sqlMappings.value,
    tabs.autoValidateAfterFill.value, tabs.preserveFilled.value,
  ]), () => { configured.value = true }, { flush: 'sync' })

  const actions = useGeneratorActions({
    schemaId: schema.schemaId,
    schemaRevision: schema.schemaRevision,
    rootElement: schema.rootElement,
    elements: schema.elements,
    mode: schema.mode,
    repeatCount: schema.repeatCount,
    repeatOverrides: schema.repeatOverrides,
    customPaths: schema.customPaths,
    fillStrategy,
    llmAlias: mapping.llmAlias,
    isHybridStrategy,
    sqlMappings: mapping.sqlMappings,
    xmlText: xml.xmlText,
    documentRevision: xml.documentRevision,
    xmlDirty: xml.xmlDirty,
    unchangedBuild: xml.unchangedBuild,
    personalRecord: xml.personalRecord,
    documentName: xml.documentName,
    buildInfo: xml.buildInfo,
    validationResult: xml.validationResult,
    xmlSyncHint: xml.xmlSyncHint,
    error,
    generating,
    filling,
    validating,
    autoValidateAfterFill: tabs.autoValidateAfterFill,
    preserveFilled: tabs.preserveFilled,
    getEditorXmlText: xml.getEditorXmlText,
    setProgrammaticXml: xml.setProgrammaticXml,
    addHistoryEntry,
    syncTree: xml.syncTreeFromEditorIfChanged,
  })

  const compare = useGeneratorCompare({
    schemaId: schema.schemaId,
    schemaRevision: schema.schemaRevision,
    documentRevision: xml.documentRevision,
    getEditorXmlText: xml.getEditorXmlText,
    xmlEditorRef: xml.xmlEditorRef,
    llmAlias: mapping.llmAlias,
    elementDocs: schema.elementDocs,
  })

  async function onEditorClear(reset = false) {
    if (filling.value) return
    if (!reset) return xml.onEditorClear()

    structureKey.value++
    fillStrategy.value = 'ai'
    mapping.llmAlias.value = connections.defaultLlmAlias.value || connections.llmAliases.value[0] || ''
    tabs.autoValidateAfterFill.value = true
    tabs.preserveFilled.value = true
    error.value = ''
    schema.rootElement.value = ''
    schema.mode.value = 'minimal'
    schema.repeatCount.value = 1
    schema.repeatOverrides.value = {}
    schema.customPaths.value = []
    mapping.resetMappings()
    mapping.mappingPresetName.value = ''
    tabs.focusStructureTab()
  }

  onScopeDispose(() => {
    actions.dispose()
    compare.clearCompareReport()
    mapping.dispose()
    xml.dispose()
    schema.disposeSchema()
  })

  const document = {
    ...xml, ...tabs, ...mapping, ...actions, ...compare,
    rootElement: schema.rootElement,
    mode: schema.mode,
    repeatCount: schema.repeatCount,
    repeatOverrides: schema.repeatOverrides,
    repeatablePaths: schema.repeatablePaths,
    customPaths: schema.customPaths,
    label, pinned, viewState, configured, structureKey, tree, error, fillStrategy, isHybridStrategy,
    generating, filling, validating, onEditorClear,
  }
  const draft = computed(() => {
    const record = xml.personalRecord.value
    const settings = Object.fromEntries(documentSettingKeys.map(key => [key, document[key].value]))
    const data = JSON.parse(JSON.stringify({
      ...settings, tabNumber: initial.tabNumber, label: label.value, pinned: pinned.value, viewState: viewState.value,
      expandedPaths: tree.expandedPaths.value, xmlDirty: xml.xmlDirty.value,
      source: xml.source.value, documentName: xml.documentName.value, wasFilling: filling.value,
      schemaId: schema.schemaId.value, schemaUpdatedAt: schema.dtdMeta.value.updatedAt,
      personalRecord: record && {
        name: record.name, content_version: record.content_version,
        category: record.category, description: record.description, folder: record.folder,
        shared_by_id: record.shared_by_id, shared_by_name: record.shared_by_name, shared_at: record.shared_at,
      },
    }))
    return {
      ...data, xmlText: xml.xmlText.value,
      unchangedBuild: xml.unchangedBuild.value,
      savedXml: data.xmlDirty ? xml.savedXml.value : undefined,
    }
  })
  return { ...document, draft }
}
