import { shallowRef } from 'vue'

// App-level dialog also protects the cached generator during logout.
export const documentDialogs = shallowRef(null)
export const logoutGuard = shallowRef(null)
export const logoutNotice = shallowRef('')

export async function allowReplacement(xml, save, action, reset = false) {
  if (reset) return await documentDialogs.value.open({ action, reset }) === 'reset'
  if (!xml.xmlDirty.value) return true
  return confirmReplacement(xml, save, action)
}

export async function allowGeneration(xml, save) {
  if (!xml.needsGenerationConfirmation.value) return true
  return confirmReplacement(xml, save, 'Сгенерировать XML заново')
}

async function confirmReplacement(xml, save, action) {
  const revision = xml.documentRevision.value
  const choice = await documentDialogs.value.open({
    action, canSave: !!xml.xmlText.value.trim(), clean: !xml.xmlDirty.value,
  })
  if (revision !== xml.documentRevision.value) return false
  if (choice === 'save') return await save() && revision === xml.documentRevision.value
  return choice === 'discard'
}

export async function confirmDocumentClose(documents, save, action, valid = () => true) {
  const snapshots = documents.map(doc => ({
    doc, revision: doc.documentRevision.value,
  }))
  const needsReview = snapshots.filter(({ doc }) => doc.xmlDirty.value || doc.filling.value)
  let selected = []
  if (needsReview.length) {
    const choice = await documentDialogs.value?.open({
      action,
      documents: needsReview.map(({ doc }) => ({
        id: doc.id, label: doc.label.value || doc.documentName.value || 'Без имени',
        dirty: doc.xmlDirty.value, canSave: !!doc.getEditorXmlText().trim(), filling: doc.filling.value,
      })),
    })
    if (!choice) return false
    selected = choice.selected
  }
  const unchanged = () => valid() && snapshots.every(({ doc, revision }) => doc.documentRevision.value === revision)
  for (const { doc } of snapshots) {
    if (!selected.includes(doc.id)) continue
    if (!unchanged() || !await save(doc)) return false
  }
  if (unchanged()) return true
  documentDialogs.value?.notify('Состояние документов изменилось. Повторите закрытие.')
  return false
}
