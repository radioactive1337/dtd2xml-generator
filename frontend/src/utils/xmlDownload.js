// Blob encodes strings as UTF-8. Legacy XML consumers use the declaration
// to interpret the actual bytes, so encode before handing the data to Blob.
const DECLARED_ENCODING = /^(\s*<\?xml\s+[^?]*?\bencoding\s*=\s*['"])([^'"]+)(?=['"])/i
const WINDOWS_1251 = /^(?:windows-1251|cp-?1251|x-cp1251)$/i

function encodeWindows1251(text) {
  // TextEncoder only supports UTF-8. Invert the single-byte decoder table.
  const table = new Map()
  const decoder = new TextDecoder('windows-1251')
  for (let byte = 128; byte <= 255; byte++) {
    if (byte !== 0x98) table.set(decoder.decode(Uint8Array.of(byte)), byte)
  }
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    const byte = code < 128 ? code : table.get(text[i])
    if (byte === undefined) return null
    bytes[i] = byte
  }
  return bytes
}

export function xmlDownloadBlob(text) {
  const match = DECLARED_ENCODING.exec(text)
  if (match && WINDOWS_1251.test(match[2])) {
    const bytes = encodeWindows1251(text.replace(/^\uFEFF/, ''))
    if (bytes) return new Blob([bytes], { type: 'application/xml;charset=windows-1251' })
  }
  const utf8 = match && !/^utf-8$/i.test(match[2])
    ? text.replace(DECLARED_ENCODING, '$1UTF-8')
    : text
  return new Blob([utf8], { type: 'application/xml;charset=utf-8' })
}
