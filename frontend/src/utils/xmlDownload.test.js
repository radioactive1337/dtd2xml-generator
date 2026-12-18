import { exportEncoding } from './xmlDownload'
import { expect, it } from 'vitest'
import { xmlDownloadBlob } from './xmlDownload'
import { readXmlFileAsText } from './readXmlFile'

it.each(['windows-1251', 'CP1251', 'cp-1251', 'x-cp1251'])('exports real %s bytes', async (encoding) => {
  const xml = `<?xml version='1.0' encoding = '${encoding}'?><doc>Ёж №1 — Тест</doc>`
  const file = xmlDownloadBlob(xml)
  const bytes = new Uint8Array(await file.arrayBuffer())
  expect([...bytes.slice(-10, -6)]).toEqual([0xd2, 0xe5, 0xf1, 0xf2])
  expect(await readXmlFileAsText(file)).toBe(xml)
})

it('preserves new characters by switching the declaration to UTF-8', async () => {
  const xml = '<?xml version="1.0" encoding="windows-1251" standalone="yes"?><doc>Тест 東京</doc>'
  const file = xmlDownloadBlob(xml)
  expect(await readXmlFileAsText(file)).toBe(xml.replace('windows-1251', 'UTF-8'))
})

it('never changes body attributes or processing instructions', async () => {
  const xml = '<?xml-stylesheet encoding="windows-1251"?><doc encoding="windows-1251">Тест</doc>'
  expect(await xmlDownloadBlob(xml).text()).toBe(xml)
})

it('displays the actual export encoding including UTF-8 fallback', () => {
  const header = '<?xml version="1.0" encoding="windows-1251"?>'
  expect(exportEncoding(header + '<a>Я</a>')).toBe('Windows-1251')
  expect(exportEncoding(header + '<a>漢</a>')).toBe('UTF-8')
})
