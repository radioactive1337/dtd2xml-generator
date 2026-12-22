import { createRenderer, h, ref, ssrContextKey } from 'vue'
import { expect, it, vi } from 'vitest'
import loader from '@monaco-editor/loader'
import AnonymizeMonaco from './AnonymizeMonaco.vue'

vi.mock('@monaco-editor/loader', () => ({ default: { init: vi.fn() } }))
vi.mock('../../composables/useTheme', () => ({ useTheme: () => ({ isDark: ref(false) }) }))

it('navigates to the requested line even when switching XML views is still loading Monaco', async () => {
  const renderer = createRenderer({
    createElement: () => ({}), createComment: () => ({}),
    insert() {}, patchProp() {}, remove() {},
  })
  const editor = {
    onDidChangeModelContent() {}, dispose() {}, revealLineInCenter() {},
    setPosition: vi.fn(), focus: vi.fn(),
  }
  let resolveLoader
  loader.init.mockReturnValueOnce(new Promise(resolve => { resolveLoader = resolve }))
  // Vitest compiles the SFC for SSR. Supply the editor host for its real mount hook.
  const app = renderer.createApp({
    ...AnonymizeMonaco,
    render: () => h('div', { ref: 'container' }),
  }, { modelValue: '<doc/>' })
  app.provide(ssrContextKey, {})
  const component = app.mount({})
  const navigation = component.goToLine(4)
  resolveLoader({ editor: { create: () => editor } })
  await navigation
  expect(editor.setPosition).toHaveBeenCalledWith({ lineNumber: 4, column: 1 })
  expect(editor.focus).toHaveBeenCalledOnce()
  app.unmount()
})
