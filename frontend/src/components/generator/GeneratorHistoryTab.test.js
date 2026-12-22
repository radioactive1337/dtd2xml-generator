import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it } from 'vitest'
import GeneratorHistoryTab from './GeneratorHistoryTab.vue'

it('preserves order, labels only known generation modes and disables missing XML', async () => {
  const history = ['custom', 'maximal', 'minimal', undefined, 'legacy', 'minimal'].map((mode, id) => ({
    id, mode, type: id === 5 ? 'fill' : 'generate', timestamp: +new Date(2026, 0, 1, 10, 13, 55 - id),
    xml_text: id === 3 ? undefined : '<PayDoc/>',
  }))
  const html = await renderToString(h(GeneratorHistoryTab, { history, maxEntries: 20 }))
  expect(html).toMatch(/Вручную.*10:13:55.*Максимальный.*10:13:54.*Минимальный.*10:13:53/s)
  expect(html.match(/Генерация ·/g)).toHaveLength(3)
  expect(html).not.toContain('Заполнение ·')
  expect(html.match(/disabled/g)).toHaveLength(1)
})
