import { ref, computed, watch } from 'vue'
import * as authApi from '../api/auth'
import { abortWorkspaceRequests } from '../api/client'
import { useAnonymizeHandoff } from './useAnonymizeHandoff'
import { logoutGuard, logoutNotice } from './documentDialogs'
import { clearStoredWorkspace } from './generator/workspaceDrafts'

const user = ref(null)
const checked = ref(false)
const loading = ref(false)
let logoutPending = false

watch(() => user.value?.id, () => {
  abortWorkspaceRequests()
  useAnonymizeHandoff().pending.value = null
}, { flush: 'sync' })

export function useAuth() {
  const isAuthenticated = computed(() => user.value !== null)
  const isAdmin = computed(() => Boolean(user.value?.is_admin))

  async function refresh() {
    loading.value = true
    try {
      user.value = await authApi.fetchMe()
    } catch {
      user.value = null
    } finally {
      checked.value = true
      loading.value = false
    }
  }

  async function checkExists(username) {
    return authApi.checkUsernameExists(username)
  }

  async function login(username, create = false, password) {
    loading.value = true
    try {
      user.value = await authApi.login(username, create, password)
      checked.value = true
      return user.value
    } finally {
      loading.value = false
    }
  }

  async function logout() {
    if (loading.value || logoutPending) return false
    logoutPending = true
    try {
      if (logoutGuard.value) {
        if (!await logoutGuard.value()) return false
      } else if (typeof indexedDB !== 'undefined' && !await clearStoredWorkspace(user.value?.id)) {
        logoutNotice.value = 'Не удалось удалить локальные черновики при выходе.'
      }
      loading.value = true
      try {
        await authApi.logout()
      } finally {
        user.value = null
        loading.value = false
      }
      return true
    } finally {
      logoutPending = false
    }
  }

  return {
    user,
    checked,
    loading,
    isAuthenticated,
    isAdmin,
    refresh,
    checkExists,
    login,
    logout,
  }
}
