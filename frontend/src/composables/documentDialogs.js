import { shallowRef } from 'vue'

// App-level dialog also protects the cached generator during logout.
export const documentDialogs = shallowRef(null)
export const logoutGuard = shallowRef(null)

export async function allowReplacement(xml, save, action, reset = false) {
  const revision = xml.documentRevision.value
  if (!xml.xmlDirty.value && !reset) return true
  const choice = await documentDialogs.value.open({
    action, dirty: xml.xmlDirty.value, canSave: !!xml.xmlText.value.trim(), reset,
  })
  if (revision !== xml.documentRevision.value) return false
  if (choice === 'save') return await save() && revision === xml.documentRevision.value
  return choice === 'discard'
}
