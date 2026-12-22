import { computed, shallowReactive, ref } from 'vue'
import { peekXmlRootElement } from '../../utils/xmlPaths'
import { documentSettingKeys, useGeneratorDocument } from './useGeneratorDocument'

export function useGeneratorWorkspace(context, editorHost) {
  const documents = shallowReactive([])
  const activeId = ref('')
  const activeDocument = computed(() => find(activeId.value))
  const reserved = new Set()
  let navigation = 0
  let openSequence = 0
  let lastTabNumber = 0

  function namePriority(doc) {
    if (doc.label.value) return 0
    if (doc.personalRecord.value || doc.source.value === 'import') return 1
    return 2
  }

  // Resolve collisions across the whole workspace, even when closing only a subset.
  const displayNames = computed(() => {
    const ordered = [...documents].sort((a, b) =>
      namePriority(a) - namePriority(b) || a.tabNumber - b.tabNumber,
    )
    const names = new Map()
    const used = new Set()
    const bases = new Set(ordered.map(doc => doc.baseName.value))
    for (const doc of ordered) {
      const base = doc.baseName.value
      let name = base
      if (used.has(name)) {
        let suffix = 2
        do {
          name = `${base} (${suffix++})`
        } while (used.has(name) || bases.has(name))
      }
      used.add(name)
      names.set(doc.id, name)
    }
    return names
  })

  function find(id) {
    return documents.find(doc => doc.id === id)
  }

  function select(id) {
    if (find(id)) {
      activeId.value = id
      navigation++
    }
  }

  function create(initial, { activate = true, id } = {}) {
    const tabNumber = initial?.tabNumber ?? lastTabNumber + 1
    lastTabNumber = Math.max(lastTabNumber, tabNumber)
    const doc = useGeneratorDocument(context, { ...initial, tabNumber }, id)
    doc.tabNumber = tabNumber
    doc.baseName = computed(() => doc.label.value || doc.personalRecord.value?.name || doc.documentName.value ||
      peekXmlRootElement(doc.xmlText.value) || `Без имени-${tabNumber}`)
    doc.displayName = computed(() => displayNames.value.get(doc.id))
    doc.xmlEditorRef.value = {
      pushUndoStop: () => editorHost.value?.pushUndoStop(doc.id),
      getValue: () => editorHost.value?.getValue(doc.id),
      setValue: (text) => editorHost.value?.setValue(text, doc.id),
      goToPosition: (line, column) => {
        if (activeId.value === doc.id) editorHost.value?.goToPosition(line, column)
      },
      clearUniqueDecorations: () => {
        if (activeId.value === doc.id) editorHost.value?.clearUniqueDecorations()
      },
    }
    documents.push(doc)
    if (activate) select(doc.id)
    return doc
  }

  function duplicate(id) {
    const doc = find(id)
    if (!doc) return
    const initial = Object.fromEntries(documentSettingKeys.map(key => [key, doc[key].value]))
    const xmlText = doc.getEditorXmlText()
    const copy = create(JSON.parse(JSON.stringify({
      ...initial, expandedPaths: doc.tree.expandedPaths.value,
      xmlText, xmlDirty: !!xmlText.trim(), source: 'copy', documentName: doc.documentName.value,
    })))
    copy.scheduleInlineValidation()
    return copy
  }

  function remove(ids, { keepEmpty = true } = {}) {
    const targets = new Set(ids)
    const oldIndex = documents.findIndex(doc => doc.id === activeId.value)
    for (let index = documents.length - 1; index >= 0; index--) {
      const doc = documents[index]
      if (!targets.has(doc.id)) continue
      doc.dispose()
      documents.splice(index, 1)
    }
    if (!documents.length && keepEmpty) create()
    else if (!find(activeId.value)) activeId.value = documents[Math.min(oldIndex, documents.length - 1)]?.id ?? ''
  }

  function isPristine(doc) {
    return doc.source.value === 'empty' && doc.documentRevision.value === 0 && !doc.label.value &&
      !doc.pinned.value && !doc.configured.value && !doc.generating.value && !doc.getEditorXmlText()
  }

  function beginOpen() {
    const active = activeDocument.value
    const reuse = active && !reserved.has(active.id) && isPristine(active)
    if (reuse) reserved.add(active.id)
    const sequence = ++openSequence
    const focused = navigation
    let finished = false
    function release() {
      if (finished) return
      finished = true
      if (reuse) reserved.delete(active.id)
    }
    return {
      finish() {
        if (finished) return
        release()
        if (active && find(active.id) !== active) return
        const doc = reuse && isPristine(active) ? active : create(undefined, { activate: false })
        if (sequence === openSequence && navigation === focused) select(doc.id)
        return doc
      },
      release,
    }
  }

  function move(id, targetId, after = false) {
    const doc = find(id)
    const target = find(targetId)
    if (!doc || !target || doc === target || doc.pinned.value !== target.pinned.value) return
    documents.splice(documents.indexOf(doc), 1)
    documents.splice(documents.indexOf(target) + Number(after), 0, doc)
  }

  function togglePin(id) {
    const doc = find(id)
    if (!doc) return
    documents.splice(documents.indexOf(doc), 1)
    doc.pinned.value = !doc.pinned.value
    const firstUnpinned = documents.findIndex(item => !item.pinned.value)
    documents.splice(firstUnpinned < 0 ? documents.length : firstUnpinned, 0, doc)
  }

  function closeTargets(command, id) {
    if (command === 'close') return find(id) ? [id] : []
    const index = documents.findIndex(doc => doc.id === id)
    return documents.filter((doc, position) => {
      if (doc.pinned.value) return false
      if (command === 'close-others') return doc.id !== id
      if (command === 'close-right') return index >= 0 && position > index
      if (command === 'close-clean') return !doc.xmlDirty.value
      return command === 'close-all'
    }).map(doc => doc.id)
  }

  return { documents, activeId, activeDocument, find, select, create, duplicate, remove, move, togglePin, closeTargets, beginOpen }
}
