export const REFERENCE_LIBRARY_MISSING = 'Эталоны недоступны. Подключите Git в «Настройках», затем откройте «Библиотека» → «Эталоны» и нажмите «Обновить из Git».'

const API_ERROR_MESSAGES = {
  'Reference XML library is not configured': REFERENCE_LIBRARY_MISSING,
  'Database alias not found': 'Алиас БД не найден',
  "Database alias '{alias}' not found in connections.json": 'Алиас БД не найден в connections.json',
  'SQL query is required': 'Укажите SQL-запрос',
  'Only SELECT queries are allowed': 'Разрешены только SELECT-запросы',
  'Streaming is not supported by this browser': 'Браузер не поддерживает потоковую передачу',
  'Fill failed': 'Ошибка заполнения',
  'Fill stream ended without a result': 'Поток заполнения завершился без результата',
  'Fill cancelled': 'Заполнение отменено',
  'Unknown error': 'Неизвестная ошибка',
  'Cannot share a document with yourself': 'Нельзя отправить документ самому себе',
  'Either source_document_name or document must be provided': 'Укажите документ для отправки',
  'Document xml_text is required': 'XML-документ пуст',
  'Invalid folder name': 'Имя папки не должно быть пустым и не может содержать / или \\',
  'Folder name is too long': 'Имя папки длиннее 80 символов',
  'Folder already exists': 'Такая папка уже есть',
  'Folder not found': 'Папка не найдена',
  'Unknown folder': 'Выбранная папка не найдена',
}

export function translateApiError(message) {
  if (!message || typeof message !== 'string') return message
  if (API_ERROR_MESSAGES[message]) return API_ERROR_MESSAGES[message]

  const dbAliasMatch = message.match(/^Database alias '([^']+)' not found/)
  if (dbAliasMatch) {
    return `Алиас БД «${dbAliasMatch[1]}» не найден`
  }

  const queryFailedMatch = message.match(/^Query failed: (.+)$/)
  if (queryFailedMatch) {
    return `Ошибка запроса: ${queryFailedMatch[1]}`
  }

  const userNotFoundMatch = message.match(/^User '([^']+)' not found$/)
  if (userNotFoundMatch) {
    return `Пользователь «${userNotFoundMatch[1]}» не найден`
  }

  return message
}
