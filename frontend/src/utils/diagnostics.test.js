import { expect, it } from 'vitest'
import { explainDiagnostic } from './diagnostics'

it.each([
  ['Element PayDoc does not carry attribute id', 'У элемента PayDoc отсутствует обязательный атрибут id'],
  ['No declaration for element cs:Test', 'Элемент cs:Test не описан в DTD'],
  ['raw diagnostic', 'raw diagnostic'],
])('explains %s without losing unknown errors', (message, label) => {
  expect(explainDiagnostic(message)).toBe(label)
})
