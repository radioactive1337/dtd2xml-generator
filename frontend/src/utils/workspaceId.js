// getRandomValues also works when an internal deployment uses plain HTTP.
export function newWorkspaceId() {
  const words = new Uint32Array(4)
  globalThis.crypto.getRandomValues(words)
  return Array.from(words, word => word.toString(16).padStart(8, '0')).join('')
}
