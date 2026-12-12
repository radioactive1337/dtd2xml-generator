import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { fillXmlStream } from '../../api/fill'
import { useGeneratorActions } from './useGeneratorActions'
import { useGeneratorXml } from './useGeneratorXml'

vi.mock('../../api/fill', () => ({ fillXmlStream: vi.fn() }))

const cleanups = []
afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose()
  vi.resetAllMocks()
})

function tab(text) {
  const scope = effectScope()
  return scope.run(() => {
    const state = {
      schemaId: ref('same-schema'), mode: ref('minimal'), rootElement: ref('doc'),
      generating: ref(false), filling: ref(false), validating: ref(false),
      fillStrategy: ref('ai'), llmAlias: ref(''), preserveFilled: ref(true),
      error: ref(''), isHybridStrategy: ref(false), autoValidateAfterFill: ref(false),
      addHistoryEntry: vi.fn(),
    }
    const xml = useGeneratorXml(state)
    xml.xmlText.value = text
    const actions = useGeneratorActions({ ...state, ...xml })
    cleanups.push(() => {
      actions.dispose()
      xml.dispose()
      scope.stop()
    })
    return { ...state, ...xml, ...actions }
  })
}

it('sends each tab’s live XML on every fill without staging even when clean', async () => {
  const a = tab('<a/>')
  const b = tab('<b/>')
  fillXmlStream.mockImplementation(async ({ xml_text }) => ({ xml_text }))
  await Promise.all([a.fill(), b.fill()])
  a.xmlEditorRef.value = { getValue: () => '<live/>' }
  await a.fill()
  expect(fillXmlStream.mock.calls.map(([r]) => r.xml_text)).toEqual(['<a/>', '<b/>', '<live/>'])
  expect(a.xmlText.value).toBe('<live/>')
  expect(b.xmlText.value).toBe('<b/>')
  expect(a.addHistoryEntry).toHaveBeenCalledTimes(2)
})

it('does not fall back to a cached document for an empty editor', async () => {
  const a = tab('<previous/>')
  a.xmlEditorRef.value = { getValue: () => '   ' }
  await a.fill()
  expect(fillXmlStream).not.toHaveBeenCalled()
  expect(a.error.value).toBeTruthy()
})

it('rejects late replies even after returning to identical text', async () => {
  const a = tab('<a/>')
  let finish
  fillXmlStream.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const pending = a.fill()
  a.onEditorContentChange('<b/>')
  await a.setProgrammaticXml('<a/>')
  expect(fillXmlStream.mock.calls[0][2].signal.aborted).toBe(true)
  finish({ xml_text: '<late/>' })
  await pending
  expect(a.xmlText.value).toBe('<a/>')
  expect(a.addHistoryEntry).not.toHaveBeenCalled()
  expect(a.filling.value).toBe(false)
})
