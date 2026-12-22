import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it } from 'vitest'
import DocumentTabs from './DocumentTabs.vue'

const tabs = [
  { id: 'a', label: 'Header', pinned: true },
  { id: 'b', label: 'PayDoc' },
  { id: 'c', label: 'Body', dirty: true },
]

it.each([[true, 'Скрыть'], [false, 'Показать']])('keeps the sidebar toggle outside the tab list when visible=%s', async (panelVisible, action) => {
  const html = await renderToString(h(DocumentTabs, {
    tabs, activeId: 'b', showPanelToggle: true, panelVisible,
  }))
  const beforeTabs = html.split('role="tablist"')[0]
  expect(beforeTabs).toContain('aria-label="Боковая панель"')
  expect(beforeTabs).toContain('aria-controls="generator-sidebar"')
  expect(beforeTabs).toContain(`aria-expanded="${panelVisible}"`)
  expect(beforeTabs).toContain(`title="${action} боковую панель (Ctrl+B)"`)
})

it('keeps unsaved changes distinct from the active document', async () => {
  const html = await renderToString(h(DocumentTabs, { tabs, activeId: 'b' }))
  expect(html.match(/class="tab-dirty"/g)).toHaveLength(1)
  expect(html).toContain('aria-label="Body · Изменён"')
  expect(html).toContain('aria-label="Header · Закреплена"')
  expect(html).toMatch(/aria-selected="true"[^>]*aria-label="PayDoc"/)
})

it('keeps command and close buttons available for every tab', async () => {
  const html = await renderToString(h(DocumentTabs, { tabs, activeId: 'b' }))
  for (const { label } of tabs) {
    expect(html).toContain(`aria-label="Команды вкладки ${label}" aria-haspopup="menu" aria-expanded="false"`)
    expect(html).toContain(`aria-label="Закрыть ${label}"`)
  }
})
