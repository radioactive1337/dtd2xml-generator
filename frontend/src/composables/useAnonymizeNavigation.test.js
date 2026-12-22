import { nextTick, reactive } from 'vue'
import { expect, it } from 'vitest'
import { useAnonymizeNavigation } from './useAnonymizeNavigation'

it('keeps only the three numbered steps and their live counters above the rules tool', () => {
  const ctx = reactive({ status: { tone: 'warning' } })
  const { tabs } = useAnonymizeNavigation(ctx)
  expect(tabs.value.map(t => [t.num, t.label])).toEqual([
    [1, 'Подготовка'], [2, 'Проверка'], [3, 'Итог'],
  ])
  ctx.analysis = { stats: { unclassified: 5, unclassified_suspicious: 2 } }
  ctx.report = { replaced: 12 }
  expect(tabs.value[1]).toMatchObject({ badge: 2, badgeTone: 'warn' })
  expect(tabs.value[2]).toMatchObject({ badge: 12, badgeTone: 'warn' })
})

it('returns from rules to the selected review list without switching XML views', async () => {
  const ctx = reactive({ apply: async () => true })
  const nav = useAnonymizeNavigation(ctx)
  ctx.analysis = { stats: { unclassified: 4 } }
  await nextTick()
  expect(nav.activeTab.value).toBe('check')
  nav.checkTab.value = 'findings'
  nav.toggleRules()
  expect(nav.activeTab.value).toBe('rules')
  nav.toggleRules()
  expect(nav.activeTab.value).toBe('check')
  expect(nav.checkTab.value).toBe('findings')
  expect(nav.view.value).toBe('source')

  await nav.run()
  nav.toggleRules()
  nav.toggleRules()
  expect(nav.activeTab.value).toBe('result')
  nav.openQueue()
  expect(nav.checkTab.value).toBe('queue')
  expect(nav.view.value).toBe('result')
})
