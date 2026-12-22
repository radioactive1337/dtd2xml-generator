export function referencesMissing(status) {
  return status?.enabled === false || status?.configured === false
}
