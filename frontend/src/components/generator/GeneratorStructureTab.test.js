import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it, vi } from 'vitest'
import GeneratorStructureTab from './GeneratorStructureTab.vue'

vi.mock('../DtdTreeView.vue', () => ({ default: { render: () => null } }))

function renderStructure(props) {
  const app = createSSRApp(GeneratorStructureTab, {
    schemaId: 'test',
    tree: {},
    elements: ['PayDoc', 'Header'],
    elementDocs: { PayDoc: 'Платёжный документ' },
    ...props,
  })
  app.directive('tab-keys', {})
  return renderToString(app)
}

it.each([
  ['minimal', 'только обязательные элементы'],
  ['maximal', 'необязательные и повторяемые'],
  ['custom', 'Выберите в дереве ветки'],
])('explains the selected %s mode', async (mode, hint) => {
  expect(await renderStructure({ mode })).toContain(hint)
})

it('shows compact documentation only for a confirmed, documented root', async () => {
  const html = await renderStructure({ rootElement: 'PayDoc' })
  expect(html).toContain('dtd-doc-block compact')
  expect(html).toContain('Платёжный документ')
  for (const rootElement of ['Header', 'Pay', '']) {
    expect(await renderStructure({ rootElement })).not.toContain('dtd-doc-block')
  }
})

it('collapses long root documentation by default', async () => {
  const html = await renderStructure({
    rootElement: 'PayDoc',
    elementDocs: { PayDoc: 'Описание документа. '.repeat(10) },
  })
  expect(html).toContain('Показать полностью')
})
