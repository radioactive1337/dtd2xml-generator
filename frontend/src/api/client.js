import axios from 'axios'
import { translateApiError } from '../utils/apiErrors'
import { PUSH_WARNINGS_REQUIRE_ACK } from '../utils/gitPushWarnings'

const client = axios.create({
  baseURL: '/api',
  timeout: 120000,
  withCredentials: true,
})

let loginRedirectPending = false
let workspace = new AbortController()

export function abortWorkspaceRequests() {
  workspace.abort()
  workspace = new AbortController()
}

export function workspaceSignal(signal) {
  return signal ? AbortSignal.any([workspace.signal, signal]) : workspace.signal
}

client.interceptors.request.use((config) => {
  if (!config.url?.startsWith('/auth/')) {
    config.signal = workspaceSignal(config.signal)
  }
  return config
}, undefined, { synchronous: true })

client.interceptors.response.use(
  (response) => response,
  (error) => {
    if (axios.isCancel(error)) return Promise.reject(error)
    const status = error.response?.status
    const url = error.config?.url
    const method = error.config?.method?.toUpperCase()
    const detail = error.response?.data?.detail
    const message =
      (detail && typeof detail === 'object' && detail.message) ||
      detail ||
      error.message ||
      'Unknown error'
    const raw = typeof message === 'string' ? message : JSON.stringify(message)
    const text = translateApiError(raw)

    if (
      status === 401 &&
      !url?.includes('/auth/login') &&
      !url?.includes('/auth/me') &&
      !loginRedirectPending &&
      typeof window !== 'undefined' &&
      !window.location.pathname.startsWith('/login')
    ) {
      loginRedirectPending = true
      const redirect = encodeURIComponent(window.location.pathname + window.location.search)
      window.location.assign(`/login?redirect=${redirect}`)
    }

    const err = new Error(text)
    err.response = error.response
    const isWarningAck =
      status === 409 &&
      detail &&
      typeof detail === 'object' &&
      detail.code === PUSH_WARNINGS_REQUIRE_ACK
    if (!isWarningAck && !url?.includes('/auth/login')) {
      console.error(
        `[API] ${method || 'REQUEST'} ${url || ''} failed` +
          (status ? ` (${status})` : '') +
          `: ${text}`,
        detail && typeof detail !== 'string' ? { detail } : undefined,
      )
    }
    return Promise.reject(err)
  },
)

export default client
