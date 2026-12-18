const messages = [
  [/^Element (\S+) does not carry attribute (\S+)/, (_, tag, attr) => `У элемента ${tag} отсутствует обязательный атрибут ${attr}`],
  [/^No declaration for attribute (\S+) of element (\S+)/, (_, attr, tag) => `В DTD у элемента ${tag} нет атрибута ${attr}`],
  [/^No declaration for element (\S+)/, (_, tag) => `Элемент ${tag} не описан в DTD`],
  [/^Element (\S+) content does not follow the DTD, expecting (.+?), got /, (_, tag, model) => `Проверьте состав и порядок дочерних элементов ${tag}. Ожидается ${model}`],
  [/^Element (\S+) was declared EMPTY/, (_, tag) => `Элемент ${tag} должен быть пустым`],
  [/^Opening and ending tag mismatch: (\S+) line \d+ and ([^, ]+)/, (_, open, close) => `Открывающий тег <${open}> закрыт тегом </${close}>`],
  [/^Premature end of data in tag (\S+)/, (_, tag) => `Отсутствует закрывающий тег </${tag}>`],
  [/^Extra content at the end/, () => 'После корневого элемента есть лишнее содержимое'],
  [/^ID (\S+) already defined/, (_, id) => `Значение идентификатора ${id} повторяется`],
  [/^StartTag: invalid element name/, () => 'Проверьте имя открывающего тега'],
  [/^DTD error:/, () => 'Не удалось прочитать схему DTD'],
]

export function explainDiagnostic(message) {
  for (const [pattern, translate] of messages) {
    const match = pattern.exec(message)
    if (match) return translate(...match)
  }
  return message
}
