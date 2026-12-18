import { useWindowSize } from '@vueuse/core'
import { computed, ref, watch, onBeforeUnmount } from 'vue'

const LEFT_PANEL_WIDTH_KEY = 'xml-gen-left-panel-width'
const LEFT_MIN = 340
const LEFT_MAX = 960

function readLeftPanelWidth(key) {
  try {
    const stored = parseInt(localStorage.getItem(key), 10)
    if (!Number.isNaN(stored)) {
      return Math.max(LEFT_MIN, Math.min(LEFT_MAX, stored))
    }
  } catch {
    // ignore storage errors
  }
  return 432
}

export function panelWidth(preferred, viewport) {
  const available = viewport >= 1200 ? viewport - 610 : viewport * 0.45
  return Math.round(Math.max(LEFT_MIN, Math.min(preferred, LEFT_MAX, available)))
}

export function useGeneratorLayout(key = LEFT_PANEL_WIDTH_KEY) {
  const { width } = useWindowSize()
  const preferred = ref(readLeftPanelWidth(key))
  const leftWidth = computed(() => panelWidth(preferred.value, width.value))
  const narrow = computed(() => width.value < 900)
  const showXml = ref(false)
  const collapsed = ref(false)
  const leftVisible = computed(() => narrow.value ? !showXml.value : !collapsed.value)
  const rightVisible = computed(() => !narrow.value || showXml.value)
  function togglePanel() {
    if (narrow.value) showXml.value = !showXml.value
    else collapsed.value = !collapsed.value
  }
  const dtdCollapsed = ref(false)

  watch(preferred, (val) => {
    try {
      localStorage.setItem(key, String(val))
    } catch {
      // ignore storage errors
    }
  })

  let activeResize = null
  let resizeStartX = 0
  let resizeStartVal = 0

  function startHResize(e) {
    activeResize = 'h'
    resizeStartX = e.clientX
    resizeStartVal = leftWidth.value
    document.addEventListener('mousemove', onResizeMove)
    document.addEventListener('mouseup', stopResize)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  function onResizeMove(e) {
    if (activeResize === 'h') {
      const delta = e.clientX - resizeStartX
      preferred.value = panelWidth(resizeStartVal + delta, width.value)
    }
  }

  function stopResize() {
    activeResize = null
    document.removeEventListener('mousemove', onResizeMove)
    document.removeEventListener('mouseup', stopResize)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }

  onBeforeUnmount(stopResize)

  return { narrow, showXml, leftVisible, rightVisible, togglePanel, leftWidth, dtdCollapsed, startHResize, stopResize }
}
