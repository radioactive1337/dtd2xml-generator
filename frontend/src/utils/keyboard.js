const focusable = 'input:enabled, select:enabled, textarea:enabled, button:enabled, a[href], [tabindex="0"]'

export function navigationIndex(key, current, count, vertical = false) {
  if (!count) return
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (key === (vertical ? 'ArrowUp' : 'ArrowLeft')) return (current + count - 1) % count
  if (key === (vertical ? 'ArrowDown' : 'ArrowRight')) return (current + 1) % count
}

export const dialogFocus = {
  mounted(el, binding) {
    const previous = document.activeElement
    const controls = () => [...el.querySelectorAll(focusable)].filter(node => node.getClientRects().length)
    const onKey = event => {
      if (event.defaultPrevented || !el.getClientRects().length || document.querySelector('dialog[open]')) return
      if (event.key === 'Escape') {
        event.preventDefault()
        binding.value()
      } else if (event.key === 'Tab') {
        const nodes = controls()
        if (!el.contains(event.target) || event.target === (event.shiftKey ? nodes[0] : nodes.at(-1))) {
          event.preventDefault()
          const next = event.shiftKey ? nodes.at(-1) : nodes[0]
          next?.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    el.restoreFocus = () => {
      document.removeEventListener('keydown', onKey)
      previous?.focus()
    }
    if (!el.contains(previous)) controls()[0]?.focus()
  },
  unmounted(el) {
    el.restoreFocus()
  },
}

export const tabKeys = {
  mounted(el) {
    el.onkeydown = event => {
      const tabs = [...el.querySelectorAll('button:enabled')]
      const index = tabs.indexOf(event.target)
      const delta = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
      if (!delta || index === -1) return
      event.preventDefault()
      const next = tabs[(index + delta + tabs.length) % tabs.length]
      next.focus()
      next.click()
    }
  },
}
