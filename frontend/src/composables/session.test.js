import { afterEach, expect, it, vi } from 'vitest'
import { compile, createRenderer, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import appSource from '../App.vue?raw'
import { useAuth } from './useAuth'
import { useGenerationHistory } from './useGenerationHistory'
import { useAnonymizeHandoff } from './useAnonymizeHandoff'

vi.mock('../api/auth', () => ({
  login: async (id) => ({ id }),
  logout: async () => {},
}))
const App = {
  setup: useAuth,
  render: compile(appSource.match(/<router-view[\s\S]*?<\/router-view>/)[0]),
}

// Mount the actual router outlet and KeepAlive without requiring a browser.
const renderer = createRenderer({
  createElement: (type) => ({ type }),
  createComment: () => ({}),
  createText: () => ({}),
  setText() {}, setElementText() {}, patchProp() {}, remove() {},
  insertStaticContent: (_, parent) => [{ parent }, { parent }],
  insert(el, parent) { el.parent = parent },
  parentNode: (el) => el.parent,
  nextSibling: () => null,
})

afterEach(() => vi.unstubAllGlobals())

it('discards cached workspaces on logout and restores only the owner’s history', async () => {
  const values = new Map([['xml-gen-history', '[{"xml_text":"legacy"}]']])
  vi.stubGlobal('localStorage', {
    getItem: (key) => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  })
  let editor
  const view = {
    name: 'AnonymizeView',
    setup() {
      editor = { source: '', ...useGenerationHistory() }
      return () => h('div')
    },
  }
  const stub = { render: () => h('div') }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/anonymize', component: view },
      { path: '/login', component: stub, meta: { public: true } },
      { path: '/', component: stub },
      { path: '/settings', component: stub },
    ],
  })
  const auth = useAuth()
  const handoff = useAnonymizeHandoff()
  await auth.login('A')
  await router.push('/anonymize')
  const app = renderer.createApp(App).use(router)
  app.mount({})
  const first = editor
  editor.source = '<private/>'
  editor.addEntry({ xml_text: '<A/>' })
  await router.push('/')
  await router.push('/anonymize')
  expect(editor).toBe(first)
  handoff.offerToGenerator('<private/>')

  async function switchTo(id) {
    await auth.logout()
    await router.replace('/login')
    await auth.login(id)
    await router.replace('/anonymize')
    await nextTick()
  }
  await switchTo('B')
  expect(editor.source).toBe('')
  expect(editor.history.value).toEqual([])
  expect(handoff.consume()).toBeNull()
  editor.addEntry({ xml_text: '<B/>' })
  first.addEntry({ xml_text: 'late' })
  await switchTo('A')
  expect(editor.source).toBe('')
  expect(editor.history.value.map((x) => x.xml_text)).toEqual(['<A/>'])
  expect(values.get('xml-gen-history')).toBe('[{"xml_text":"legacy"}]')
  app.unmount()
  await auth.logout()
})
