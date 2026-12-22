import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it } from 'vitest'
import { isHandoffBlocked, primaryReportAction, reportStatus } from '../../utils/anonymize'
import AnonymizeReport from './AnonymizeReport.vue'
import AnonymizeSettings from './AnonymizeSettings.vue'

async function renderReport(fields, { resultStale = false, forceHandoff = false } = {}) {
  const report = {
    replaced: 0, by_category: [], unclassified: [], unresolved_suspicious: 0,
    leak_check: { ok: true }, warnings: [], consistency: 'document', ...fields,
  }
  const ctx = {
    report, status: reportStatus(report), resultStale, forceHandoff,
    handoffBlocked: resultStale || isHandoffBlocked(report, forceHandoff),
  }
  const html = await renderToString(h(AnonymizeReport, { ctx }))
  const counts = Object.fromEntries(
    Array.from(html.matchAll(/<dt[^>]*>([^<]+)<\/dt>\s*<dd[^>]*>([^<]+)<\/dd>/g), m => [m[1], m[2]]),
  )
  return { counts, html, action: primaryReportAction(ctx) }
}

it.each([
  ['document', 'Только в этом документе'],
  ['user', 'Одинаковые замены для меня'],
  ['project', 'Единые замены для команды'],
])('uses the same label in settings and the report for API mode %s', async (consistency, label) => {
  const ctx = { consistency, categories: [], enabledCategories: [], schemas: [] }
  const settings = await renderToString(h(AnonymizeSettings, { ctx }))
  expect(settings).toContain(label)
  expect(settings).toContain('должны ввести одинаковый seed')
  expect(settings.includes('id="anon-seed"')).toBe(consistency === 'project')
  const { html } = await renderReport({ consistency })
  expect(html).toContain(label)
})

it.each([
  [0, 1, 1],
  [0, 2, 1],
  [1, 2, 1],
  [0, 0, 0],
])('separates category values (%i), text matches (%i) and affected values (%i)', async (replaced, replacements, changed) => {
  const { counts } = await renderReport({ replaced, sweep: { replacements, values_changed: changed } })
  expect(counts['Значений заменено по категориям']).toBe(String(replaced))
  expect(counts['Замены в свободном тексте']).toBe(String(replacements))
  expect(counts['Значений с заменами в свободном тексте']).toBe(String(changed))
  expect(counts['Из них подозрительных']).toBe('0')
})

it('distinguishes missing sweep statistics from zero replacements', async () => {
  const { counts } = await renderReport({ replaced: 2 })
  expect(counts['Значений заменено по категориям']).toBe('2')
  expect(counts['Замены в свободном тексте']).toBe('Нет данных')
  expect(counts['Значений с заменами в свободном тексте']).toBe('Нет данных')
})

it('keeps suspicious fields visible and handoff blocked after a text replacement', async () => {
  const { counts, html } = await renderReport({
    sweep: { replacements: 1, values_changed: 1 },
    unclassified: [{ element: 'Sender' }, { element: 'Name' }], unresolved_suspicious: 1,
  })
  expect(counts['Полей без категории']).toBe('2')
  expect(counts['Из них подозрительных']).toBe('1')
  expect(html).not.toContain('Эти поля остались как есть')
  expect(html).toContain('Выдача заблокирована')
  expect(html).toContain('В XML могут остаться персональные данные')
  expect(html).toContain('aria-describedby="handoff-risk"')
  expect(html).toContain('Разрешить выдачу с предупреждениями')
  expect(html).toMatch(/btn-primary[^>]*>Перейти к проверке/)
  expect(html.match(/<button[^>]* disabled/g)).toHaveLength(4)
})

it.each([
  [{ leak_check: { ok: false, items: [{ path: '/Doc', attr: '#text', line: 4 }] } }, 'стр. 4'],
  [{ llm: { incomplete: true } }, 'ИИ не смог проверить'],
  [{ unchanged: 2 }, 'Не удалось заменить значений — 2'],
  [{ unresolved_free_text: 1 }, 'Проверьте свободный текст'],
  [{ status: 'needs_review' }, 'Сервер запросил проверку'],
])('explains a block without directing the user to an empty queue (%j)', async (fields, reason) => {
  const { html, action } = await renderReport(fields)
  expect(action).toBe('run')
  expect(html).toContain(reason)
  expect(html).not.toContain('Перейти к проверке')
  expect(html.match(/<button[^>]* disabled/g)).toHaveLength(4)
})

it('prioritizes download for a clean report or explicit consent only', async () => {
  const fields = { unresolved_suspicious: 1 }
  const clean = await renderReport({})
  const confirmed = await renderReport(fields, { forceHandoff: true })
  expect(confirmed.html).toContain('Выдача разрешена с предупреждениями')
  for (const { html, action } of [clean, confirmed]) {
    expect(action).toBe('download')
    expect(html.match(/btn-primary/g)).toHaveLength(1)
    expect(html).toMatch(/btn-primary[^>]*>\s*Скачать/)
    expect(html).not.toContain(' disabled')
  }
})

it('requires a rerun for stale results even after consent', async () => {
  const { html, action } = await renderReport({ unresolved_suspicious: 1 }, { resultStale: true, forceHandoff: true })
  expect(action).toBe('run')
  expect(html).toContain('Результат устарел')
  expect(html).not.toContain('checkbox')
  expect(html).not.toContain('Перейти к проверке')
  expect(html.match(/<button[^>]* disabled/g)).toHaveLength(4)
})
