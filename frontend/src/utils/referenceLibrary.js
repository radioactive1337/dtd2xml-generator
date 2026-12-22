import { REFERENCE_LIBRARY_MISSING } from './apiErrors'

export function referencesMissing(status) {
  return status?.enabled === false || status?.configured === false
}

export function missingReferenceHint(status) {
  if (!referencesMissing(status)) return ''
  if (status.enabled && (status.git_configured || status.git_auth_required === false)) {
    return 'Эталоны ещё не загружены. Откройте «Библиотека» → «Эталоны» и нажмите «Обновить из Git».'
  }
  return REFERENCE_LIBRARY_MISSING
}
