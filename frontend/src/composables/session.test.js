import { afterEach, expect, it, vi } from 'vitest'
import { compile, createRenderer, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import appSource from '../App.vue?raw'
import { useAuth } from './useAuth'
import { useGenerationHistory } from './useGenerationHistory'
import { useAnonymizeHandoff } from './useAnonymizeHandoff'
import { logoutGuard } from './documentDialogs'

vi.mock('../api/auth', () => ({
  login: async (id) => ({ id }),
  logout: async () => {},
}))
const App = {
  setup: useAuth,
  components: { GeneratorView: { render: () => h('div') } },
  render: compile(appSource.match(/<router-view[\s\S]*?<\/router-view>/)[0]),
}

// Mount the actual router outlet and KeepAlive without requiring a browser.
function removeNode(node) {
  const siblings = node.parent?.children
  const index = siblings?.indexOf(node) ?? -1
  if (index >= 0) siblings.splice(index, 1)
  node.parent = null
}

function insertNode(node, parent, anchor) {
  removeNode(node)
  parent.children ||= []
  const index = parent.children.indexOf(anchor)
  parent.children.splice(index < 0 ? parent.children.length : index, 0, node)
  node.parent = parent
}

const renderer = createRenderer({
  createElement: (type) => ({ type, style: {} }),
  createComment: () => ({}),
  createText: () => ({}),
  setText() {}, setElementText() {}, patchProp() {},
  remove: removeNode,
  insert: insertNode,
  parentNode: (el) => el.parent,
  nextSibling: el => el.parent?.children?.[el.parent.children.indexOf(el) + 1] ?? null,
})

afterEach(() => vi.unstubAllGlobals())

it('keeps the authenticated user when the workspace cancels logout', async () => {
  const auth = useAuth()
  await auth.login('workspace-owner')
  logoutGuard.value = vi.fn().mockResolvedValue(false)
  try {
    expect(await auth.logout()).toBe(false)
    expect(auth.user.value.id).toBe('workspace-owner')
    expect(logoutGuard.value).toHaveBeenCalledOnce()
  } finally {
    logoutGuard.value = null
    await auth.logout()
  }
})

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

it('keeps 20 entries and persists only metadata above 256 KiB', async () => {
  const values = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  })
  const auth = useAuth()
  await auth.login('history')
  const history = useGenerationHistory()
  for (let i = 0; i < 21; i++) history.addEntry({ xml_text: String(i) })
  history.addEntry({ root_element: 'Large', xml_text: 'я'.repeat(131073) })
  expect(history.history.value[0].xml_text).toHaveLength(131073)
  const reloaded = useGenerationHistory().history.value
  expect(reloaded).toHaveLength(20)
  expect(reloaded[0].root_element).toBe('Large')
  expect(reloaded[0].xml_text).toBeUndefined()
  await auth.logout()
})
