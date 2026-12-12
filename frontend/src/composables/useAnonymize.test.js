import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useAnonymize } from './useAnonymize'
import * as api from '../api/anonymize'

const { save, push } = vi.hoisted(() => ({ save: vi.fn(), push: vi.fn() }))
vi.mock('vue', async (original) => ({ ...await original(), onMounted: vi.fn(), onBeforeUnmount: vi.fn() }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
vi.mock('./useXmlLibrary', () => ({ useXmlLibrary: () => ({ saveCurrentDocument: save }) }))
vi.mock('../api/anonymize', () => ({
  analyzeXml: vi.fn(), applyAnonymization: vi.fn(), suggestCategories: vi.fn(),
  upsertAnonymizeRules: vi.fn(async () => ({ user: [] })),
}))

let scope, ctx
const output = { xml_text: '<A/>', report: { status: 'clean' } }
beforeEach(() => {
  vi.useFakeTimers()
  scope = effectScope()
  ctx = scope.run(useAnonymize)
  ctx.setSource('<original/>')
})
afterEach(() => {
  ctx.clearAll()
  scope.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('rejects a late apply after import even when the adapter ignores abort', async () => {
  let finish
  api.applyAnonymization.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const old = ctx.apply()
  await ctx.importFile(new Blob(['<B/>']))
  expect(api.applyAnonymization.mock.calls[0][1].aborted).toBe(true)
  finish(output)
  expect(await old).toBe(false)
  expect(ctx.sourceXml).toBe('<B/>')
  expect(ctx.result).toBeNull()
  expect(ctx.handoffBlocked).toBe(true)
})

it('clears analysis, apply and AI work, ignoring late responses', async () => {
  const finishes = []
  for (const fn of [api.analyzeXml, api.applyAnonymization, api.suggestCategories]) {
    fn.mockImplementationOnce(() => new Promise(resolve => finishes.push(resolve)))
  }
  ctx.analysis = { unclassified: [{ key: 'name' }] }
  const pending = [ctx.analyzeNow(), ctx.apply(), ctx.suggestForQueue()]
  ctx.clearAll()
  expect([ctx.analyzing, ctx.applying, ctx.suggesting]).toEqual([false, false, false])
  finishes.forEach(resolve => resolve({ ...output, suggestions: { name: 'email' } }))
  await Promise.all(pending)
  expect([ctx.analysis, ctx.result, ctx.sourceXml]).toEqual([null, null, ''])
  expect(ctx.llmSuggestions).toEqual({})
  expect(vi.getTimerCount()).toBe(0)
})

it('only the latest analysis may publish results or stop the spinner', async () => {
  let finish
  api.analyzeXml.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const first = ctx.analyzeNow()
  ctx.onSourceEdited('<B/>')
  finish({ root_element: 'A' })
  await first
  expect(ctx.analysis).toBeNull()
  api.analyzeXml.mockResolvedValueOnce({ root_element: 'B' })
  await vi.runAllTimersAsync()
  expect(ctx.analysis.root_element).toBe('B')
})

it('checks all four actions, resets consent on rerun and never exports stale XML', async () => {
  const click = vi.fn()
  const writeText = vi.fn()
  vi.stubGlobal('document', { createElement: () => ({ click }) })
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  api.applyAnonymization.mockResolvedValue({ ...output, report: { leak_check: { ok: false } } })
  const issue = async () => {
    ctx.downloadResult()
    await ctx.copyResult()
    await ctx.saveResultToLibrary({ name: 'demo' })
    ctx.openInGenerator()
  }
  await ctx.apply()
  await issue()
  for (const fn of [click, writeText, save, push]) expect(fn).not.toHaveBeenCalled()
  ctx.forceHandoff = true
  await issue()
  for (const fn of [click, writeText, save, push]) expect(fn).toHaveBeenCalledOnce()
  await ctx.apply()
  expect(ctx.forceHandoff).toBe(false)
  ctx.forceHandoff = true
  await ctx.rules.addRules([])
  expect(ctx.forceHandoff).toBe(false)
  expect(ctx.resultStale).toBe(true)
  ctx.forceHandoff = true
  await issue()
  for (const fn of [click, writeText, save, push]) expect(fn).toHaveBeenCalledOnce()
  ctx.stripComments = false
  expect(ctx.forceHandoff).toBe(false)
})
