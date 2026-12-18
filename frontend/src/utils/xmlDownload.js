// Blob encodes strings as UTF-8. Legacy XML consumers use the declaration
// to interpret the actual bytes, so encode before handing the data to Blob.
const DECLARED_ENCODING = /^(\s*<\?xml\s+[^?]*?\bencoding\s*=\s*['"])([^'"]+)(?=['"])/i
const WINDOWS_1251 = /^(?:windows-1251|cp-?1251|x-cp1251)$/i

function buildTable() {
  // TextEncoder only supports UTF-8. Invert the single-byte decoder table.
  const table = new Map()
  const decoder = new TextDecoder('windows-1251')
  for (let byte = 128; byte <= 255; byte++) {
    if (byte !== 0x98) table.set(decoder.decode(Uint8Array.of(byte)), byte)
  }
  return table
}

let table
export function exportEncoding(text) {
  if (!WINDOWS_1251.test(DECLARED_ENCODING.exec(text)?.[2])) return 'UTF-8'
  table ||= buildTable()
  for (const char of text.replace(/^\uFEFF/, '')) {
    if (char.charCodeAt(0) >= 128 && !table.has(char)) return 'UTF-8'
  }
  return 'Windows-1251'
}

function encodeWindows1251(text) {
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    const byte = code < 128 ? code : table.get(text[i])
    bytes[i] = byte
  }
  return bytes
}

export function xmlDownloadBlob(text) {
  const match = DECLARED_ENCODING.exec(text)
  if (exportEncoding(text) === 'Windows-1251') {
    const bytes = encodeWindows1251(text.replace(/^\uFEFF/, ''))
    return new Blob([bytes], { type: 'application/xml;charset=windows-1251' })
  }
  const utf8 = match && !/^utf-8$/i.test(match[2])
    ? text.replace(DECLARED_ENCODING, '$1UTF-8')
    : text
  return new Blob([utf8], { type: 'application/xml;charset=utf-8' })
}
