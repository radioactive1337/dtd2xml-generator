<template>
  <div class="xml-editor">
    <div class="editor-header" @keydown.esc="closeMenus">
      <div class="editor-actions">
        <input ref="fileInput" type="file" accept=".xml,text/xml,application/xml" hidden @change="onFileSelect" />
        <button title="Импорт XML из файла" aria-label="Импорт" @click="triggerImport">
          <UiIcon name="import" /><span>Импорт</span>
        </button>
        <span class="command-divider" aria-hidden="true"></span>
        <div ref="formatMenuRef" class="format-split">
          <button :disabled="readOnly || !modelValue" :title="modelValue ? 'Форматировать (Alt+Shift+F)' : 'Добавьте XML'"
                  aria-label="Форматировать" @click="formatDocument">
            <UiIcon name="format" /><span>Формат<span class="long-label">ировать</span></span>
          </button>
          <button class="arrow" :disabled="readOnly || !modelValue" :aria-expanded="formatMenuOpen"
                  aria-label="Другие виды форматирования" @click="toggleFormatMenu"><UiIcon name="down" /></button>
          <div v-if="formatMenuOpen" class="more-dropdown-menu format-menu">
            <button @click="formatIndentAttributes">Атрибуты с новой строки</button>
          </div>
        </div>
        <span class="command-divider" aria-hidden="true"></span>
        <div ref="saveRef" class="format-split">
          <button :disabled="!canSave" :title="canSave ? 'Сохранить в библиотеку (Ctrl+S)' : 'Добавьте XML или дождитесь сохранения'"
                  aria-label="Сохранить" @click="save(false)">
            <UiIcon name="save" /><span>Сохранить</span>
          </button>
          <button class="arrow" :disabled="!canSave" :aria-expanded="saveOpen" aria-label="Варианты сохранения"
                  @click="toggleSaveMenu"><UiIcon name="down" /></button>
          <div v-if="saveOpen" class="more-dropdown-menu">
            <button @click="save(true)">Сохранить как… <kbd>Ctrl+Shift+S</kbd></button>
          </div>
        </div>
        <button :disabled="!modelValue" :title="modelValue ? 'Экспорт XML' : 'Добавьте XML'" aria-label="Экспорт" @click="downloadXml">
          <UiIcon name="export" /><span>Экспорт</span>
        </button>
        <span class="command-divider" aria-hidden="true"></span>
        <div ref="moreRef" class="more-dropdown">
          <button :aria-expanded="moreOpen" aria-label="Ещё" title="Ещё" @click="toggleMoreMenu">
            <UiIcon name="more" /><span>Ещё</span>
          </button>
          <div v-if="moreOpen" class="more-dropdown-menu">
            <small v-if="!modelValue">Для работы с документом добавьте XML</small>
            <small v-if="modelValue && !hasSelection">Выделите фрагмент XML для преобразования</small>
            <button :disabled="readOnly || !hasSelection" @click="onMoreEscape">Экранировать</button>
            <button :disabled="readOnly || !hasSelection" @click="onMoreUnescape">Деэкранировать</button>
            <button :disabled="readOnly || !hasSelection" :title="clearAttributesTitle" @click="clearAttributesInSelection">
              Очистить значения атрибутов
            </button>
            <label v-if="hasSelection" title="name у тегов cs:* задаёт ключ поля">
              <input v-model="keepCsName" type="checkbox" /> Сохранить name (cs:*)
            </label>
            <hr />
            <button v-if="gitPushEnabled" :disabled="!modelValue" @click="onMoreGitPush">Отправить в Git</button>
            <button :disabled="!modelValue" @click="onMoreShare">Поделиться</button>
            <hr />
            <button :disabled="readOnly || (!modelValue && !dirty)" @click="clearEditor(false)">Очистить документ</button>
            <button class="danger" :disabled="readOnly" @click="clearEditor(true)">Сбросить генератор</button>
          </div>
        </div>
      </div>
    </div>
    <p v-if="importError" class="import-error">{{ importError }}</p>
    <div class="editor-stage">
      <div ref="editorContainer" class="editor-container" />
      <div v-if="!modelValue" class="empty-hint">
        <strong>Выберите корневой элемент и сгенерируйте XML</strong>
        <span>Импортируйте файл или вставьте XML через <kbd>Ctrl+V</kbd></span>
      </div>
    </div>

    <div v-if="showPushDialog" class="save-dialog-backdrop" v-dialog-focus="closePushDialog" @click.self="closePushDialog">
      <form class="save-dialog push-dialog" role="dialog" aria-modal="true" aria-label="Отправить в Git" @submit.prevent="submitPush">
        <h4 class="save-dialog-title">Отправить в Git</h4>
        <p v-if="pushFolderName" class="push-path-hint">
          Путь: <code>{{ pushTargetPath }}</code>
        </p>
        <p class="push-overwrite-hint">
          Если файл уже есть в репозитории, он будет перезаписан.
        </p>
        <p class="push-fill-hint">
          Для отправки в Git должно быть заполнено не менее 15% атрибутов документа.
        </p>
        <label class="save-label">
          Имя файла
          <input
            v-model="pushFilename"
            type="text"
            class="save-input"
            required
            :disabled="gitPushSubmitting"
            autofocus
          />
        </label>
        <label class="save-label">
          Сообщение коммита (необязательно)
          <input
            v-model="pushCommitMessage"
            type="text"
            class="save-input"
            :disabled="gitPushSubmitting"
          />
        </label>
        <div v-if="gitPushWarnings.length" class="push-warnings">
          <p class="push-warnings-heading">{{ pushWarningsHeading }}</p>
          <ul class="push-warnings-list">
            <li v-for="(warning, index) in gitPushWarnings" :key="index">
              <button
                v-if="warning?.line"
                type="button"
                class="push-warning-link"
                @click="goToPosition(warning.line, 1)"
              >
                {{ formatPushWarningLabel(warning) }}
              </button>
              <span v-else>{{ formatPushWarningLabel(warning) }}</span>
            </li>
          </ul>
          <p v-if="pushWarningsTruncated" class="push-warnings-more">
            … и ещё {{ gitPushWarningCount - gitPushWarnings.length }}
          </p>
          <label class="push-warnings-ack">
            <input
              v-model="warningsAcknowledged"
              type="checkbox"
              :disabled="gitPushSubmitting"
            />
            <span>Я ознакомился с предупреждениями и всё равно хочу отправить</span>
          </label>
        </div>
        <div v-if="gitPushError" class="push-feedback push-feedback-error">
          <p v-if="pushErrorParsed.heading" class="push-feedback-heading">{{ pushErrorParsed.heading }}</p>
          <ul v-if="pushErrorParsed.items.length" class="push-feedback-list">
            <li v-for="(item, index) in pushErrorParsed.items" :key="index">
              <code v-if="item.location" class="push-feedback-loc">{{ item.location }}</code>
              <span>{{ item.message }}</span>
            </li>
          </ul>
          <p v-if="pushErrorParsed.more" class="push-feedback-more">{{ pushErrorParsed.more }}</p>
        </div>
        <p v-else-if="gitPushMessage" class="push-feedback push-feedback-success">{{ gitPushMessage }}</p>
        <div class="save-dialog-actions">
          <button
            type="button"
            class="btn-secondary btn-sm"
            :disabled="gitPushSubmitting"
            @click="closePushDialog"
          >
            {{ gitPushMessage ? 'Закрыть' : 'Отмена' }}
          </button>
          <button
            v-if="!gitPushMessage"
            type="submit"
            class="btn-primary btn-sm"
            :disabled="pushSubmitDisabled"
          >
            {{ pushSubmitLabel }}
          </button>
        </div>
      </form>
    </div>

  </div>
</template>

<script setup>
import { ref, watch, computed, onMounted, onBeforeUnmount } from 'vue'
import { onClickOutside } from '@vueuse/core'
import UiIcon from './UiIcon.vue'
import loader from '@monaco-editor/loader'
import { formatXmlIndentAttributes, registerXmlFormatter } from '../utils/formatXml'
import { escapeXmlText, unescapeXmlText } from '../utils/escapeXml'
import { clearAttributeValues, openTagPrefix } from '../utils/clearAttributeValues'
import { readXmlFileAsText } from '../utils/readXmlFile'
import { xmlDownloadBlob } from '../utils/xmlDownload'
import { peekXmlRootElement } from '../utils/xmlPaths'
import { formatPushWarningLabel, parsePushFeedback } from '../utils/gitPushWarnings'
import { formatWarnings } from '../utils/ruPlural'
import { useTheme } from '../composables/useTheme'

const props = defineProps({
  beginImport: { type: Function, required: true },
  documents: { type: Array, required: true },
  activeId: { type: String, required: true },
  readOnly: { type: Boolean, default: false },
  modelValue: { type: String, default: '' },
  filename: { type: String, default: 'generated.xml' },
  validationErrors: { type: Array, default: () => [] },
  canSave: { type: Boolean, default: false },
  dirty: Boolean,
  uniqueRanges: { type: Array, default: () => [] },
  gitPushEnabled: { type: Boolean, default: false },
  rootElement: { type: String, default: '' },
  gitPushSubmitting: { type: Boolean, default: false },
  gitPushMessage: { type: String, default: '' },
  gitPushError: { type: String, default: '' },
  gitPushWarnings: { type: Array, default: () => [] },
  gitPushWarningCount: { type: Number, default: 0 },
})

const emit = defineEmits([
  'content-change',
  'view-state',
  'import',
  'document-paste',
  'clear',
  'save',
  'share',
  'push-to-git',
  'push-dialog-open',
  'push-dialog-close',
  'cursor',
])

const { isDark } = useTheme()

const editorContainer = ref(null)
const fileInput = ref(null)
const importError = ref('')
const showPushDialog = ref(false)
const pushFilename = ref('')
const pushCommitMessage = ref('')
const hasSelection = ref(false)
const moreOpen = ref(false)
const saveOpen = ref(false)
const saveRef = ref(null)
const moreRef = ref(null)
const formatMenuOpen = ref(false)
const formatMenuRef = ref(null)
const KEEP_CS_NAME_KEY = 'xml-gen-keep-cs-name'
const keepCsName = ref(readKeepCsNamePreference())

function readKeepCsNamePreference() {
  try {
    const stored = localStorage.getItem(KEEP_CS_NAME_KEY)
    if (stored === null) return true
    return stored === 'true'
  } catch {
    return true
  }
}

watch(keepCsName, (val) => {
  try {
    localStorage.setItem(KEEP_CS_NAME_KEY, String(val))
  } catch {
    // ignore storage errors
  }
})

const clearAttributesTitle = computed(() =>
  keepCsName.value
    ? 'Очистить значения атрибутов в выделении. name у тегов cs:* не трогается. Значения из DTD подставятся при заполнении.'
    : 'Очистить значения всех атрибутов в выделении (attr=""). Значения из DTD подставятся при заполнении.',
)

const pushFolderName = computed(
  () => peekXmlRootElement(props.modelValue) || props.rootElement || '',
)

const pushTargetPath = computed(() => {
  const folder = pushFolderName.value || 'root'
  const file = pushFilename.value.trim() || 'document.xml'
  return `${folder}/${file}`
})

const warningsAcknowledged = ref(false)

const pushWarningsTruncated = computed(
  () => props.gitPushWarningCount > props.gitPushWarnings.length,
)

const pushWarningsHeading = computed(() => {
  const count = props.gitPushWarningCount || props.gitPushWarnings.length
  return `Перед отправкой в Git: ${formatWarnings(count)}`
})

const pushErrorParsed = computed(() => parsePushFeedback(props.gitPushError))

const pushSubmitDisabled = computed(() => {
  if (!pushFilename.value.trim() || props.gitPushSubmitting) return true
  if (props.gitPushWarnings.length && !warningsAcknowledged.value) return true
  return false
})

const pushSubmitLabel = computed(() => {
  if (props.gitPushSubmitting) {
    return props.gitPushWarnings.length ? 'Отправка…' : 'Проверка…'
  }
  if (props.gitPushWarnings.length) return 'Отправить всё равно'
  return 'Отправить'
})

function defaultPushFilename() {
  const peeked = peekXmlRootElement(editor?.getValue() ?? props.modelValue)
  if (peeked) return `${peeked}.xml`
  const base = (props.filename || 'generated.xml').replace(/\.xml$/i, '')
  return `${base || 'document'}.xml`
}
let editor = null
let monaco = null
let modelId = ''
let uniqueDecorations = null
let switchingModel = false
const models = new Map()

function setValue(text, id = modelId, silent = true) {
  const entry = models.get(id)
  if (!entry || entry.model.getValue() === text) return
  const { model } = entry
  entry.silent = silent
  try {
    model.pushStackElement()
    model.pushEditOperations(null, [{
      range: model.getFullModelRange(),
      text,
      forceMoveMarkers: true,
    }], () => null)
    model.pushStackElement()
  } finally {
    entry.silent = false
  }
}

function reconcileModels() {
  if (!editor) return
  const ids = new Set(props.documents.map(doc => doc.id))
  for (const doc of props.documents) {
    if (models.has(doc.id)) continue
    const model = monaco.editor.createModel(doc.xmlText.value, 'xml', monaco.Uri.from({
      scheme: 'xml-generator', path: `/${doc.id}.xml`,
    }))
    const entry = { model, viewState: doc.viewState.value, silent: false, subscription: null }
    entry.subscription = model.onDidChangeContent(() => {
      if (doc.id === modelId) clearUniqueDecorations()
      if (!entry.silent) emit('content-change', model.getValue(), doc.id)
    })
    models.set(doc.id, entry)
  }
  if (modelId !== props.activeId) {
    captureViewState()
    switchingModel = true
    clearUniqueDecorations()
    modelId = props.activeId
    const entry = models.get(modelId)
    editor.setModel(entry?.model ?? null)
    if (entry?.viewState) editor.restoreViewState(entry.viewState)
    switchingModel = false
    emit('cursor', editor.getPosition() || { lineNumber: 1, column: 1 })
    hasSelection.value = !!editor.getSelection() && !editor.getSelection().isEmpty()
  }
  editor.updateOptions({ readOnly: props.readOnly })
  for (const [id, entry] of models) {
    if (ids.has(id)) continue
    entry.subscription.dispose()
    entry.model.dispose()
    models.delete(id)
  }
  applyUniqueDecorations(props.uniqueRanges)
  applyValidationErrors(props.validationErrors)
}

function captureViewState() {
  const entry = models.get(modelId)
  if (!entry || switchingModel) return
  const state = editor.saveViewState()
  if (!state) return
  const viewState = { cursorState: state.cursorState, viewState: state.viewState, contributionsState: {} }
  if (JSON.stringify(viewState) === JSON.stringify(entry.viewState)) return
  entry.viewState = viewState
  emit('view-state', modelId, viewState)
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function tagRangeOnLine(model, line, tag) {
  const text = model.getLineContent(line)
  const match = new RegExp(`<${escapeRegExp(tag)}(?=[\\s/>])`).exec(text)
  if (!match) return null
  const startColumn = match.index + 1
  const endColumn = startColumn + 1 + tag.length
  return { startColumn, endColumn }
}

function applyUniqueDecorations(targets) {
  if (!editor || !monaco) return
  const model = editor.getModel()
  if (!model) return
  const lineCount = model.getLineCount()
  const list = []

  for (const t of targets || []) {
    // Support both the element-target shape ({ line, tag }) and legacy line ranges.
    const line = t?.line ?? t?.start_line
    if (!line || line < 1 || line > lineCount) continue
    const hover = {
      value: `Уникальный элемент: ${t.path || t.tag || ''} (нет ни в одном эталоне)`,
    }

    let range = null
    if (t.tag) {
      const cols = tagRangeOnLine(model, line, t.tag)
      if (cols) range = new monaco.Range(line, cols.startColumn, line, cols.endColumn)
    }

    if (range) {
      list.push({
        range,
        options: {
          className: 'xml-unique-token',
          glyphMarginClassName: 'xml-unique-glyph',
          glyphMarginHoverMessage: hover,
          hoverMessage: hover,
          overviewRuler: {
            color: '#f59e0b',
            position: monaco.editor.OverviewRulerLane.Right,
          },
        },
      })
    } else {
      // Fallback: no tag found on the line — mark the whole line.
      list.push({
        range: new monaco.Range(line, 1, line, 1),
        options: {
          isWholeLine: true,
          className: 'xml-unique-line',
          glyphMarginClassName: 'xml-unique-glyph',
          glyphMarginHoverMessage: hover,
          overviewRuler: {
            color: '#f59e0b',
            position: monaco.editor.OverviewRulerLane.Right,
          },
        },
      })
    }
  }

  if (uniqueDecorations) {
    uniqueDecorations.set(list)
  } else {
    uniqueDecorations = editor.createDecorationsCollection(list)
  }
}

function clearUniqueDecorations() {
  if (uniqueDecorations) {
    uniqueDecorations.clear()
    uniqueDecorations = null
  }
}

function isFullDocumentPaste(range) {
  const model = editor?.getModel()
  if (!model || !range) return false
  const full = model.getFullModelRange()
  return (
    range.startLineNumber === 1 &&
    range.startColumn === 1 &&
    range.endLineNumber === full.endLineNumber &&
    range.endColumn === full.endColumn
  )
}

function onEditorPaste(e) {
  if (props.readOnly || !isFullDocumentPaste(e?.range)) return
  const text = editor.getValue()
  if (text?.trim()) emit('document-paste', text, modelId)
}

onMounted(async () => {
  monaco = await loader.init()
  registerXmlFormatter(monaco)
  if (!editorContainer.value) return
  editor = monaco.editor.create(editorContainer.value, {
    model: null,
    theme: isDark.value ? 'vs-dark' : 'vs',
    readOnly: props.readOnly,
    minimap: { enabled: false },
    wordWrap: 'on',
    fontSize: 14,
    padding: { top: 10 },
    lineNumbersMinChars: 3,
    ariaLabel: 'Редактор XML',
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace",
    tabSize: 2,
    glyphMargin: true,
    scrollBeyondLastLine: false,
    automaticLayout: true,
  })

  editor.onDidPaste(onEditorPaste)
  editor.onDidChangeCursorPosition(({ position }) => emit('cursor', position))
  editor.onDidChangeCursorSelection(() => {
    hasSelection.value = !editor.getSelection()?.isEmpty()
    captureViewState()
  })
  editor.onDidScrollChange(captureViewState)
  reconcileModels()
})

watch(() => [props.activeId, props.documents.map(doc => doc.id), props.readOnly], reconcileModels, { flush: 'post' })
watch(() => props.activeId, () => {
  if (!showPushDialog.value) return
  showPushDialog.value = false
  emit('push-dialog-close')
})

watch(
  () => props.uniqueRanges,
  (ranges) => applyUniqueDecorations(ranges),
  { deep: true },
)

watch(isDark, (dark) => {
  if (monaco) monaco.editor.setTheme(dark ? 'vs-dark' : 'vs')
})

function applyValidationErrors(errors) {
  if (!editor || !monaco) return
  const model = editor.getModel()
  if (!model) return

  const lineCount = model.getLineCount()
  const markers = errors.map((err) => {
    const line = err.line > 0 && err.line <= lineCount ? err.line : 1
    const startCol = err.column > 0 ? err.column : 1
    const lineContent = model.getLineContent(line) || ''
    const endCol = line === err.line && err.column > 0
      ? Math.min(startCol + lineContent.length, 9999)
      : 9999
    return {
      severity: monaco.MarkerSeverity.Error,
      startLineNumber: line,
      startColumn: startCol,
      endLineNumber: line,
      endColumn: endCol,
      message: err.message,
    }
  })

  monaco.editor.setModelMarkers(model, 'dtd-validation', markers)
}

watch(() => props.validationErrors, applyValidationErrors, { deep: true })

onBeforeUnmount(() => {
  editor?.dispose()
  for (const entry of models.values()) {
    entry.subscription.dispose()
    entry.model.dispose()
  }
  models.clear()
})

function downloadXml() {
  if (!props.modelValue) return
  const blob = xmlDownloadBlob(props.modelValue)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = props.filename
  a.click()
  URL.revokeObjectURL(url)
}

function triggerImport() {
  importError.value = ''
  fileInput.value?.click()
}

async function onFileSelect(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return

  importError.value = ''
  const reservation = props.beginImport()
  try {
    const text = await readXmlFileAsText(file)
    if (!text.trim()) {
      importError.value = 'Файл пуст'
      return
    }
    emit('import', { text, fileName: file.name }, reservation)
  } catch (err) {
    importError.value = err.message || 'Не удалось импортировать XML'
  } finally {
    reservation.release()
  }
}

async function formatDocument() {
  if (!editor || props.readOnly) return
  closeFormatMenu()
  await editor.getAction('editor.action.formatDocument')?.run()
}

function formatIndentAttributes() {
  if (!editor || props.readOnly) return
  closeFormatMenu()
  setValue(formatXmlIndentAttributes(editor.getValue()), modelId, false)
}

function closeFormatMenu() {
  formatMenuOpen.value = false
}

function toggleFormatMenu() {
  saveOpen.value = false
  formatMenuOpen.value = !formatMenuOpen.value
  if (formatMenuOpen.value) moreOpen.value = false
}

function replaceSelection(transform) {
  if (!editor || props.readOnly) return
  const selection = editor.getSelection()
  const model = editor.getModel()
  if (!selection?.isEmpty() && model) {
    const text = model.getValueInRange(selection)
    editor.executeEdits('xml-text-transform', [{
      range: selection,
      text: transform(text),
      forceMoveMarkers: true,
    }])
  }
}

function escapeSelection() {
  replaceSelection(escapeXmlText)
}

function unescapeSelection() {
  replaceSelection(unescapeXmlText)
}

function clearAttributesInSelection() {
  closeMoreMenu()
  if (!editor || props.readOnly) return
  const selection = editor.getSelection()
  const model = editor.getModel()
  if (selection?.isEmpty() || !model) return
  const text = model.getValueInRange(selection)
  const startOffset = model.getOffsetAt(selection.getStartPosition())
  const prefix = openTagPrefix(model.getValue().slice(0, startOffset))
  editor.executeEdits('xml-text-transform', [{
    range: selection,
    text: clearAttributeValues(text, { keepCsName: keepCsName.value, prefix }),
    forceMoveMarkers: true,
  }])
}

function closeMoreMenu() {
  moreOpen.value = false
}

function toggleMoreMenu() {
  saveOpen.value = false
  moreOpen.value = !moreOpen.value
  if (moreOpen.value) formatMenuOpen.value = false
}

function onMoreEscape() {
  escapeSelection()
  closeMoreMenu()
}

function onMoreUnescape() {
  unescapeSelection()
  closeMoreMenu()
}

function closeMenus() {
  const button = moreOpen.value ? moreRef.value?.querySelector('button')
    : (formatMenuOpen.value ? formatMenuRef : saveRef).value?.querySelector('.arrow')
  if (moreOpen.value || formatMenuOpen.value || saveOpen.value) button?.focus()
  moreOpen.value = formatMenuOpen.value = saveOpen.value = false
}

onClickOutside(saveRef, () => { saveOpen.value = false })

function onMoreGitPush() {
  closeMenus()
  onGitPushClick()
}

function onMoreShare() {
  closeMenus()
  emit('share')
}

onClickOutside(moreRef, closeMoreMenu)
onClickOutside(formatMenuRef, closeFormatMenu)

function clearEditor(reset) {
  if (props.readOnly) return
  closeMenus()
  emit('clear', reset)
}

function onGitPushClick() {
  pushFilename.value = defaultPushFilename()
  pushCommitMessage.value = ''
  warningsAcknowledged.value = false
  showPushDialog.value = true
  emit('push-dialog-open')
}

function closePushDialog() {
  if (props.gitPushSubmitting) return
  showPushDialog.value = false
  emit('push-dialog-close')
}

function submitPush() {
  const filename = pushFilename.value.trim()
  if (!filename || props.gitPushSubmitting) return
  if (props.gitPushWarnings.length && !warningsAcknowledged.value) return
  emit('push-to-git', {
    filename,
    commitMessage: pushCommitMessage.value.trim(),
    acknowledgeWarnings: props.gitPushWarnings.length > 0 && warningsAcknowledged.value,
  })
}

watch(
  () => props.gitPushMessage,
  (message) => {
    if (message) showPushDialog.value = true
  },
)

watch(
  () => props.gitPushWarnings,
  () => {
    warningsAcknowledged.value = false
  },
)

function toggleSaveMenu() {
  moreOpen.value = formatMenuOpen.value = false
  saveOpen.value = !saveOpen.value
}

function save(asCopy) {
  closeMenus()
  emit('save', asCopy)
}

function goToPosition(line, column) {
  if (!editor || !line || line < 1) return
  const position = { lineNumber: line, column: column > 0 ? column : 1 }
  editor.setPosition(position)
  editor.revealPositionInCenter(position)
  editor.focus()
}

function getValue(id = modelId) {
  return models.get(id)?.model.getValue()
}

// Keep typing after Ctrl+S in a separate undo group, even for background saves.
function pushUndoStop(id) {
  models.get(id)?.model.pushStackElement()
}

defineExpose({ save, goToPosition, getValue, setValue, pushUndoStop, clearUniqueDecorations })
</script>

<style scoped>
.xml-editor {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.xml-editor { container-type: inline-size; }
.editor-header, .editor-actions, .format-split, .editor-header button {
  display: flex;
  align-items: center;
}
.editor-header {
  background: var(--bg);
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
  justify-content: space-between;
}
.editor-header button {
  background: transparent;
  color: var(--text);
  padding: 5px 7px;
  font-size: 13px;
  font-weight: 400;
  gap: 5px;
  white-space: nowrap;
}
.editor-header button:hover:enabled, .editor-header button[aria-expanded=true] { background: var(--border); }
.editor-header .arrow { padding: 5px 2px; }
.editor-header svg { flex: none; }
.editor-actions { gap: 2px; padding: 4px; }
.format-split, .more-dropdown { position: relative; }
.command-divider {
  flex: 0 0 1px;
  height: 16px;
  margin-inline: 5px;
  background: var(--border);
}
.more-dropdown-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 20;
  min-width: 232px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 4px 14px #0003;
  padding: 4px;
  max-height: 65dvh;
  overflow-y: auto;
}
.more-dropdown-menu button { width: 100%; justify-content: space-between; }
.more-dropdown-menu small, .more-dropdown-menu label { display: block; padding: 5px 7px; color: var(--text-muted); font-size: 12px; }
.more-dropdown-menu hr { border: none; border-top: 1px solid var(--border); margin: 4px; }
.more-dropdown-menu .danger { color: var(--danger); }
.format-menu { right: auto; left: 0; }
.empty-hint {
  pointer-events: none;
  position: absolute;
  top: 36%;
  left: 10%;
  right: 10%;
  text-align: center;
  font-size: 14px;
  line-height: 1.7;
  color: var(--text-muted);
}
.empty-hint strong { display: block; font-size: 16px; font-weight: 500; color: var(--text); }
kbd { border: 1px solid var(--border); padding: 1px 4px; font: 12px var(--font-mono); border-radius: 3px; }
@container (min-width: 590px) {
  .editor-header { flex-wrap: nowrap; }
  .editor-actions { flex-shrink: 0; }
}
@container (max-width: 760px) {
  .long-label { display: none; }
  .editor-header button { padding-inline: 5px; }
  .editor-actions > button svg, .format-split > button:first-child svg { display: none; }
}
@container (max-width: 460px) {
  .command-divider { display: none; }
  .editor-actions { width: 100%; justify-content: space-between; }
  .editor-actions button:not(.more-dropdown-menu button) { padding-inline: 3px; font-size: 12px; }
  .more-dropdown > button span { display: none; }
  .editor-actions .format-split:nth-of-type(2) .more-dropdown-menu { right: -48px; }
}
@container (max-width: 350px) {
  .editor-actions { flex-wrap: wrap; }
}
.import-error {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--danger, #ef4444);
}

.editor-stage {
  position: relative;
  flex: 1;
  min-height: 0;
}

.editor-container {
  flex: 1;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.btn-sm {
  padding: 4px 8px;
  font-size: 12px;
}

.save-dialog-backdrop {
  position: fixed;
  inset: 0;
  background: color-mix(in srgb, var(--bg, #000) 40%, transparent);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
}

.save-dialog {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 16px;
  width: min(360px, 90vw);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.push-dialog {
  width: min(460px, 92vw);
}

.save-dialog-title {
  margin: 0;
  font-size: 14px;
}

.save-label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--text-muted);
}

.save-input {
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  font-size: 13px;
  background: var(--bg);
  color: var(--text);
}

.save-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.push-path-hint {
  margin: 0;
  font-size: 12px;
  color: var(--text-muted);
}

.push-path-hint code {
  font-family: var(--font-mono);
  font-size: 12px;
}

.push-overwrite-hint,
.push-fill-hint {
  margin: 0;
  font-size: 12px;
  color: var(--text-muted);
}

.push-feedback {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
}

.push-feedback-error {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--danger, #ef4444) 40%, var(--border));
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--danger, #ef4444) 12%, transparent);
  color: var(--danger, #ef4444);
}

.push-feedback-heading {
  margin: 0;
  font-weight: 600;
}

.push-feedback-list {
  margin: 0;
  padding: 0 0 0 1.15em;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 180px;
  overflow: auto;
}

.push-feedback-list li {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.push-feedback-loc {
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 500;
  overflow-wrap: anywhere;
  opacity: 0.85;
}

.push-feedback-more {
  margin: 0;
  color: var(--text-muted);
}

.push-feedback-success {
  color: var(--success, #22c55e);
}

.push-warnings {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--warning) 40%, var(--border));
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--warning) 12%, transparent);
}

.push-warnings-heading {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--warning);
}

.push-warnings-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 160px;
  overflow: auto;
}

.push-warnings-list li {
  font-size: 12px;
  line-height: 1.4;
  color: var(--warning);
}

.push-warning-link {
  display: inline;
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.push-warning-link:hover {
  opacity: 0.85;
}

.push-warnings-more {
  margin: 0;
  font-size: 12px;
  color: var(--text-muted);
}

.push-warnings-ack {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--text);
  cursor: pointer;
}

.push-warnings-ack input[type="checkbox"] {
  width: 14px;
  height: 14px;
  min-width: 14px;
  max-width: 14px;
  margin: 1px 0 0;
  padding: 0;
  flex-shrink: 0;
  background: transparent;
  border: none;
  accent-color: var(--accent);
}

.push-warnings-ack span {
  flex: 1;
  min-width: 0;
}
</style>

<style>
/* Not scoped: Monaco renders decoration nodes outside the component scope. */
.xml-unique-token {
  background: rgba(245, 158, 11, 0.28);
  border-radius: 3px;
  box-shadow: 0 0 0 1px rgba(245, 158, 11, 0.55);
}

.xml-unique-line {
  background: rgba(245, 158, 11, 0.16);
}

.xml-unique-glyph {
  background: #f59e0b;
  width: 4px !important;
  margin-left: 3px;
  border-radius: 2px;
}
</style>
