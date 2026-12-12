import { ref } from 'vue'
import { useAuth } from './useAuth'

const HISTORY_KEY = 'xml-gen-history'
const MAX_ENTRIES = 20
// XML larger than this is not persisted to localStorage; the entry is still
// shown in the current session but the xml_text field is omitted on save.
const MAX_XML_PERSIST_BYTES = 256 * 1024 // 256 KB

function loadHistory(key) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function prepareForStorage(entry) {
  const xmlBytes = entry.xml_text ? new TextEncoder().encode(entry.xml_text).length : 0
  if (xmlBytes > MAX_XML_PERSIST_BYTES) {
    const { xml_text: _dropped, ...rest } = entry
    return rest
  }
  return entry
}

function persistHistory(key, entries) {
  const list = entries.map(prepareForStorage)
  while (list.length > 0) {
    try {
      localStorage.setItem(key, JSON.stringify(list))
      return entries
    } catch {
      list.pop()
      entries = entries.slice(0, list.length)
    }
  }
  try {
    localStorage.removeItem(key)
  } catch {
    // ignore storage errors
  }
  return []
}

export function useGenerationHistory() {
  // Capture the owner at mount time, including for callbacks finishing after logout.
  const { user } = useAuth()
  const owner = user.value
  const key = owner && `${HISTORY_KEY}:${owner.id}`
  const history = ref(key ? loadHistory(key) : [])

  function addEntry(entry) {
    if (!key || user.value !== owner) return
    const item = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      ...entry,
    }
    let next = [item, ...history.value]
    if (next.length > MAX_ENTRIES) {
      next = next.slice(0, MAX_ENTRIES)
    }
    history.value = persistHistory(key, next)
    return item
  }

  function removeEntry(id) {
    if (!key || user.value !== owner) return
    const next = history.value.filter((entry) => entry.id !== id)
    history.value = persistHistory(key, next)
  }

  function clearHistory() {
    if (!key || user.value !== owner) return
    history.value = persistHistory(key, [])
  }

  return { history, addEntry, removeEntry, clearHistory, maxEntries: MAX_ENTRIES }
}
