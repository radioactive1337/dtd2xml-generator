<template>
  <section class="library-section">
    <div class="library-header">
      <div class="library-tabs" role="tablist" aria-label="Библиотека" v-tab-keys>
        <button
          type="button"
          class="library-tab"
          :class="{ 'library-tab--active': activeScope === 'shared' }"
          role="tab"
          :aria-selected="activeScope === 'shared'"
          @click="setScope('shared')"
        >
          Эталоны
        </button>
        <button
          type="button"
          class="library-tab"
          :class="{ 'library-tab--active': activeScope === 'personal' }"
          role="tab"
          :aria-selected="activeScope === 'personal'"
          @click="setScope('personal')"
        >
          Мои документы
        </button>
      </div>
    </div>

    <div class="library-search-row">
      <div class="library-search-wrap">
        <span class="library-search-icon">⌕</span>
        <input
          v-model="searchQuery"
          type="search"
          class="library-search-input"
          :placeholder="activeScope === 'shared' ? 'Поиск по категориям и документам…' : 'Поиск по названию, описанию, папке…'"
          autocomplete="off"
          @keydown.escape="searchQuery = ''"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="library-search-clear"
          aria-label="Очистить поиск"
          @click="searchQuery = ''"
        >×</button>
      </div>
      <span v-if="searchQuery && activeScope === 'shared'" class="library-search-count">
        {{ searchMatchCount }}
      </span>
      <span v-if="searchQuery && activeScope === 'personal'" class="library-search-count">
        {{ filteredPersonalDocuments.length }}
      </span>
    </div>

    <p v-if="loading" role="status">Загрузка…</p>
    <p v-else-if="libraryError" class="library-error" role="alert">{{ libraryError }}</p>
    <p v-if="openingDocuments" role="status">Открываем XML…</p>

    <div v-if="activeScope === 'shared'" class="library-pane">
      <p v-if="!loading && !libraryError && referencesMissing(syncStatus)" class="library-hint">
        {{ REFERENCE_LIBRARY_MISSING }}. Личные XML доступны в разделе «Мои документы».
      </p>
      <div v-if="!loading && syncStatus?.enabled" class="shared-toolbar">
        <button
          type="button"
          class="btn-secondary btn-sm"
          v-if="canSyncFromGit"
          :disabled="syncing"
          @click="onSync"
        >
          {{ syncing ? 'Обновление…' : 'Обновить из Git' }}
        </button>
        <span v-if="syncStatus?.last_sync" class="sync-meta">
          {{ formatSyncTime(syncStatus.last_sync) }}
          <span v-if="syncStatus.commit_sha" class="sync-sha">{{ syncStatus.commit_sha }}</span>
        </span>
      </div>
      <p v-if="!loading && !libraryError && syncStatus?.enabled && syncStatus.configured && !sharedCategories.length" class="library-hint">
        Каталог эталонов пуст.<template v-if="canSyncFromGit"> Нажмите «Обновить из Git» для загрузки.</template>
      </p>

      <div
        v-if="!loading && syncStatus?.enabled && syncStatus?.git_auth_required && !syncStatus?.git_configured"
        class="library-hint"
      >
        Для синхронизации добавьте личный Git-токен в
        <router-link to="/settings">Настройках</router-link>.
      </div>


      <ul v-if="searchFilteredCategories.length" class="category-list">
        <li v-for="cat in searchFilteredCategories" :key="cat.name" class="category-item">
          <button
            type="button"
            class="category-toggle"
            :class="{ 'category-toggle--current': categoryMatchesCurrentRoot(cat) }"
            :aria-expanded="isCategoryExpanded(cat.name)"
            :aria-current="categoryMatchesCurrentRoot(cat) ? 'true' : undefined"
            @click="toggleCategory(cat.name)"
          >
            <span class="category-chevron" :class="{ 'category-chevron--open': isCategoryExpanded(cat.name) }">▶</span>
            <span class="category-name" v-html="highlightMatch(cat.name, searchQuery)" />
            <span
              v-if="categoryRootDiffers(cat)"
              class="category-root"
              :title="`Корневой элемент: ${cat.root_element}`"
            >{{ cat.root_element }}</span>
            <span class="category-count">{{ cat.document_count }}</span>
          </button>
          <ul v-if="isCategoryExpanded(cat.name)" class="doc-list">
            <template v-if="isCategoryLoading(cat.name)">
              <li class="doc-loading">Загрузка…</li>
            </template>
            <template v-else>
              <li
                v-for="doc in getVisibleDocs(cat.name)"
                :key="doc.doc_id"
              >
                <button
                  type="button"
                  class="doc-item doc-item--button"
                  :title="`Открыть «${doc.title}»`"
                  @click="$emit('open-shared', cat.name, doc.doc_id)"
                >
                  <span class="doc-title" v-html="highlightMatch(doc.title, searchQuery)" />
                </button>
              </li>
              <li
                v-if="categoryDocuments[cat.name] !== undefined && getVisibleDocs(cat.name).length === 0"
                class="doc-loading"
              >
                {{ searchQuery ? 'Документов с таким названием нет' : 'Нет документов' }}
              </li>
            </template>
          </ul>
        </li>
      </ul>
      <p v-else-if="!libraryError && !loading && sharedCategories.length && searchQuery && !searchFilteredCategories.length" class="library-hint">
        По запросу «{{ searchQuery }}» ничего не найдено.
      </p>
    </div>

    <div v-else class="library-pane">
      <div class="personal-toolbar">
        <button type="button" class="btn-secondary btn-sm" @click="beginCreateFolder">
          Новая папка
        </button>
      </div>
      <form v-if="creatingFolder" class="folder-create" @keydown.esc="cancelCreateFolder" @submit.prevent="submitCreateFolder">
        <input
          v-model="draftFolderName"
          type="text"
          class="folder-create-input"
          maxlength="80"
          placeholder="Имя папки"
          aria-label="Имя папки"
          autofocus
        />
        <button type="submit" class="btn-secondary btn-sm" :disabled="!draftFolderName.trim()">
          Создать
        </button>
        <button type="button" class="btn-secondary btn-sm" @click="cancelCreateFolder">
          Отмена
        </button>
      </form>
      <p v-if="folderFormError" class="library-error" role="alert">{{ folderFormError }}</p>

      <p v-if="canDragDocuments" class="library-hint">Перетащите документ на папку</p>

      <div
        v-for="section in personalSections"
        :key="section.key"
        class="folder-block"
        :class="{ 'folder-block--drop': dropTargetKey === section.key }"
        @dragover="onFolderDragOver($event, section.key)"
        @dragleave="onFolderDragLeave($event, section.key)"
        @drop="onFolderDrop($event, section)"
      >
        <div class="folder-header">
          <div v-if="renamingFolder === section.name" class="folder-rename">
            <input
              v-model="renameDraft"
              type="text"
              class="folder-create-input"
              maxlength="80"
              :aria-label="`Новое имя папки ${section.name}`"
              autofocus
              @keydown.enter.prevent="submitRename(section.name)"
              @keydown.esc.prevent="cancelRename"
            />
            <button type="button" class="btn-secondary btn-sm" @click="submitRename(section.name)">
              Ок
            </button>
            <button type="button" class="btn-secondary btn-sm" @click="cancelRename">
              Отмена
            </button>
          </div>
          <button
            v-else
            type="button"
            class="category-toggle folder-toggle"
            :aria-expanded="isFolderOpen(section.key)"
            @click="toggleFolder(section.key)"
          >
            <span class="category-chevron" :class="{ 'category-chevron--open': isFolderOpen(section.key) }">▶</span>
            <span class="category-name">{{ section.name }}</span>
            <span class="category-count">{{ section.docs.length }}</span>
          </button>
          <div v-if="!section.loose && renamingFolder !== section.name" class="folder-actions">
            <button
              type="button"
              class="btn-secondary btn-sm"
              title="Переименовать папку"
              @click="beginRename(section.name)"
            >
              Переименовать
            </button>
            <button
              type="button"
              class="btn-secondary btn-sm btn-icon"
              title="Удалить папку"
              :aria-label="`Удалить папку ${section.name}`"
              @click="askDeleteFolder(section.name)"
            >
              ×
            </button>
          </div>
        </div>
        <ul v-if="isFolderOpen(section.key)" class="doc-list">
          <li v-if="!section.docs.length" class="doc-loading">Нет документов</li>
          <li
            v-for="doc in section.docs"
            :key="doc.name"
            class="doc-item"
            :class="{ 'doc-item--dragging': draggingName === doc.name }"
            :draggable="canDragDocuments"
            :title="canDragDocuments ? 'Перетащите в папку' : undefined"
            @dragstart="onDocDragStart($event, doc)"
            @dragend="onDocDragEnd"
          >
            <div class="doc-info">
              <span class="doc-title" v-html="highlightMatch(doc.name, searchQuery)" />
              <span
                v-if="currentSchemaId && doc.schema_id && doc.schema_id !== currentSchemaId"
                class="doc-schema-hint"
              >
                другая схема DTD
              </span>
              <span v-if="doc.shared_by_name" class="doc-shared-badge">от {{ doc.shared_by_name }}</span>
              <span
                v-if="doc.description"
                class="doc-desc"
                v-html="highlightMatch(doc.description, searchQuery)"
              />
            </div>
            <div class="doc-actions" @dragstart.stop.prevent>
              <button
                type="button"
                class="btn-secondary btn-sm"
                title="Поделиться"
                @click="$emit('share-personal', doc.name)"
              >
                Поделиться
              </button>
              <button
                type="button"
                class="btn-secondary btn-sm"
                @click="$emit('open-personal', doc.name)"
              >
                Открыть
              </button>
              <button
                type="button"
                class="btn-secondary btn-sm btn-icon"
                title="Удалить"
                aria-label="Удалить документ"
                @click="$emit('delete-personal', doc.name)"
              >
                ×
              </button>
            </div>
          </li>
        </ul>
      </div>

      <p v-if="showPersonalEmpty" class="library-hint">Нет сохранённых документов.</p>
      <p v-else-if="showPersonalSearchEmpty" class="library-hint">
        По запросу «{{ searchQuery }}» ничего не найдено.
      </p>
    </div>
  </section>
</template>

<script setup>
import { referencesMissing } from '../../utils/referenceLibrary'
import { REFERENCE_LIBRARY_MISSING } from '../../utils/apiErrors'
import { ref, computed, watch } from 'vue'

const props = defineProps({
  openingDocuments: { type: Number, default: 0 },
  activeScope: { type: String, default: 'shared' },
  sharedCategories: { type: Array, default: () => [] },
  personalDocuments: { type: Array, default: () => [] },
  personalFolders: { type: Array, default: () => [] },
  syncStatus: { type: Object, default: null },
  syncing: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
  libraryError: { type: String, default: '' },
  categoryDocuments: { type: Object, default: () => ({}) },
  loadingCategory: { type: String, default: null },
  currentSchemaId: { type: String, default: '' },
  currentRootElement: { type: String, default: '' },
})

const emit = defineEmits([
  'update:activeScope',
  'sync',
  'expand-category',
  'open-shared',
  'open-personal',
  'share-personal',
  'delete-personal',
  'create-folder',
  'rename-folder',
  'delete-folder',
  'move-personal',
])

const canSyncFromGit = computed(() => {
  const status = props.syncStatus
  if (!status?.enabled) return false
  if (status.git_auth_required && !status.git_configured) return false
  return true
})

const expandedCategory = ref(null)
const searchQuery = ref('')
const creatingFolder = ref(false)
const draftFolderName = ref('')
const folderFormError = ref('')
const renamingFolder = ref('')
const renameDraft = ref('')
const collapsedFolders = ref({})
const draggingName = ref('')
const dropTargetKey = ref('')

// Reset search when switching scopes
watch(() => props.activeScope, () => { searchQuery.value = '' })

// ── Text search helpers ──────────────────────────────────────────────────────

function normalizeSearch(s) {
  return (s || '').toLowerCase().trim()
}

function normalizeLabelKey(s) {
  return (s || '').toLowerCase().replace(/[\s_\-]+/g, '')
}

function categoryRootDiffers(cat) {
  const root = cat.root_element
  if (!root) return false
  return normalizeLabelKey(cat.name) !== normalizeLabelKey(root)
}

function categoryMatchesCurrentRoot(cat) {
  const current = normalizeLabelKey(props.currentRootElement)
  if (!current) return false
  return (
    normalizeLabelKey(cat.name) === current ||
    normalizeLabelKey(cat.root_element) === current
  )
}

function textContains(text, query) {
  if (!query) return true
  return normalizeSearch(text).includes(normalizeSearch(query))
}

function highlightMatch(text, query) {
  if (!query || !text) return escapeHtml(text || '')
  const escaped = escapeHtml(text)
  const escapedQuery = escapeHtml(query.trim())
  if (!escapedQuery) return escaped
  const regex = new RegExp(`(${escapedQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')
  return escaped.replace(regex, '<mark class="search-highlight">$1</mark>')
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// ── Shared search ────────────────────────────────────────────────────────────

// Track categories where expand-category was emitted but docs haven't arrived yet.
// Using a plain reactive object so Vue tracks property add/delete.
const pendingLoadCategories = ref({})

function requestCategoryLoad(name) {
  if (
    !props.categoryDocuments[name] &&
    props.loadingCategory !== name &&
    !pendingLoadCategories.value[name]
  ) {
    pendingLoadCategories.value[name] = true
    emit('expand-category', name)
  }
}

// When docs arrive for a pending category, clear its pending flag.
watch(
  () => props.categoryDocuments,
  (docs) => {
    for (const name of Object.keys(pendingLoadCategories.value)) {
      if (docs[name] !== undefined) {
        delete pendingLoadCategories.value[name]
      }
    }
  },
  { deep: false },
)

const searchFilteredCategories = computed(() => {
  const q = normalizeSearch(searchQuery.value)
  let list = props.sharedCategories
  if (q) {
    list = list.filter((cat) => {
      if (textContains(cat.name, q)) return true
      if (textContains(cat.root_element, q)) return true
      const docs = props.categoryDocuments[cat.name]
      if (docs) return docs.some((d) => textContains(d.title, q))
      return false
    })
  }
  if (!normalizeLabelKey(props.currentRootElement)) return list
  return [...list].sort((a, b) => {
    const aMatch = categoryMatchesCurrentRoot(a) ? 0 : 1
    const bMatch = categoryMatchesCurrentRoot(b) ? 0 : 1
    return aMatch - bMatch
  })
})

// Trigger lazy loading for all visible categories whenever search query changes.
watch(searchQuery, (q) => {
  if (!q) {
    pendingLoadCategories.value = {}
    return
  }
  for (const cat of searchFilteredCategories.value) {
    requestCategoryLoad(cat.name)
  }
})

// Also trigger when filtered set changes (e.g. root-element filter applied alongside text search).
watch(searchFilteredCategories, (cats) => {
  if (!searchQuery.value) return
  for (const cat of cats) {
    requestCategoryLoad(cat.name)
  }
})

// A category is "expanded" when:
//   - manually toggled, OR
//   - search is active and docs are loaded / loading / pending
function isCategoryExpanded(name) {
  if (searchQuery.value) {
    return (
      props.categoryDocuments[name] !== undefined ||
      props.loadingCategory === name ||
      !!pendingLoadCategories.value[name]
    )
  }
  return expandedCategory.value === name
}

// True while we're waiting for this category's docs during a search.
function isCategoryLoading(name) {
  return (
    props.loadingCategory === name ||
    (!!searchQuery.value && !!pendingLoadCategories.value[name] && props.categoryDocuments[name] === undefined)
  )
}

function categoryMatchesSearchDirectly(cat, q) {
  return textContains(cat.name, q) || textContains(cat.root_element, q)
}

function getVisibleDocs(catName) {
  const docs = props.categoryDocuments[catName] || []
  const q = normalizeSearch(searchQuery.value)
  if (!q) return docs
  // If the category itself matched (by name or root_element) — show all its docs.
  const cat = props.sharedCategories.find((c) => c.name === catName)
  if (cat && categoryMatchesSearchDirectly(cat, q)) return docs
  // Category matched only because some doc titles match — filter to those docs.
  return docs.filter((d) => textContains(d.title, q))
}

const searchMatchCount = computed(() => {
  let n = 0
  for (const cat of searchFilteredCategories.value) {
    const docs = props.categoryDocuments[cat.name]
    if (docs) n += getVisibleDocs(cat.name).length
    else n += cat.document_count
  }
  return n
})

// ── Personal search ──────────────────────────────────────────────────────────

const orderedFolders = computed(() =>
  [...props.personalFolders].sort((a, b) => a.localeCompare(b, 'ru', { sensitivity: 'base' })),
)

function documentMatchesQuery(doc, query) {
  return (
    textContains(doc.name, query) ||
    textContains(doc.description, query) ||
    textContains(doc.shared_by_name, query)
  )
}

const filteredPersonalDocuments = computed(() => {
  const q = normalizeSearch(searchQuery.value)
  if (!q) return props.personalDocuments
  const folderHits = new Set(orderedFolders.value.filter((name) => textContains(name, q)))
  return props.personalDocuments.filter(
    (doc) => folderHits.has(doc.folder) || documentMatchesQuery(doc, q),
  )
})

const personalSections = computed(() => {
  const q = normalizeSearch(searchQuery.value)
  const known = new Set(props.personalFolders)
  const sections = []
  for (const name of orderedFolders.value) {
    const all = props.personalDocuments.filter((doc) => doc.folder === name)
    if (!q) {
      sections.push({ key: name, name, docs: all, loose: false })
      continue
    }
    if (textContains(name, q)) {
      sections.push({ key: name, name, docs: all, loose: false })
      continue
    }
    const docs = all.filter((doc) => documentMatchesQuery(doc, q))
    if (docs.length) sections.push({ key: name, name, docs, loose: false })
  }
  const loose = props.personalDocuments.filter((doc) => !doc.folder || !known.has(doc.folder))
  const looseDocs = q ? loose.filter((doc) => documentMatchesQuery(doc, q)) : loose
  const showLoose = looseDocs.length > 0 || (!q && props.personalFolders.length > 0)
  if (showLoose) {
    sections.push({ key: '__ungrouped__', name: 'Без группы', docs: looseDocs, loose: true })
  }
  return sections
})

const canDragDocuments = computed(
  () => !searchQuery.value && props.personalFolders.length > 0 && props.personalDocuments.length > 0,
)

const showPersonalEmpty = computed(
  () => !props.libraryError && !props.loading && !searchQuery.value && !props.personalFolders.length && !props.personalDocuments.length,
)

const showPersonalSearchEmpty = computed(
  () => !props.libraryError && !props.loading && !!searchQuery.value && personalSections.value.length === 0,
)

function folderNameError(name) {
  const trimmed = name.trim()
  if (!trimmed) return 'Введите имя папки'
  if (trimmed.length > 80) return 'Имя папки длиннее 80 символов'
  if (/[\\/\u0000-\u001f]/.test(trimmed) || trimmed === '.' || trimmed === '..') {
    return 'Имя папки не должно быть пустым и не может содержать / или \\'
  }
  return ''
}

function beginCreateFolder() {
  folderFormError.value = ''
  draftFolderName.value = ''
  creatingFolder.value = true
  cancelRename()
}

function cancelCreateFolder() {
  creatingFolder.value = false
  draftFolderName.value = ''
  folderFormError.value = ''
}

function submitCreateFolder() {
  const reason = folderNameError(draftFolderName.value)
  folderFormError.value = reason
  if (reason) return
  emit('create-folder', draftFolderName.value.trim())
  creatingFolder.value = false
  draftFolderName.value = ''
}

function beginRename(name) {
  folderFormError.value = ''
  renamingFolder.value = name
  renameDraft.value = name
  cancelCreateFolder()
}

function cancelRename() {
  renamingFolder.value = ''
  renameDraft.value = ''
}

function submitRename(name) {
  const reason = folderNameError(renameDraft.value)
  folderFormError.value = reason
  if (reason) return
  const next = renameDraft.value.trim()
  if (next !== name) emit('rename-folder', name, next)
  cancelRename()
}

function askDeleteFolder(name) {
  const ok = window.confirm(`Удалить папку «${name}»? Документы останутся в «Без группы».`)
  if (!ok) return
  emit('delete-folder', name)
}

function documentFolder(doc) {
  if (!doc?.folder || !props.personalFolders.includes(doc.folder)) return ''
  return doc.folder
}

function onDocDragStart(event, doc) {
  if (!canDragDocuments.value) {
    event.preventDefault()
    return
  }
  draggingName.value = doc.name
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', doc.name)
}

function onDocDragEnd() {
  draggingName.value = ''
  dropTargetKey.value = ''
}

function onFolderDragOver(event, key) {
  if (!draggingName.value) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
  dropTargetKey.value = key
}

function onFolderDragLeave(event, key) {
  const next = event.relatedTarget
  if (next instanceof Node && event.currentTarget.contains(next)) return
  if (dropTargetKey.value === key) dropTargetKey.value = ''
}

function onFolderDrop(event, section) {
  event.preventDefault()
  const name = draggingName.value || event.dataTransfer.getData('text/plain')
  draggingName.value = ''
  dropTargetKey.value = ''
  if (!name) return
  const folder = section.loose ? '' : section.name
  const doc = props.personalDocuments.find((item) => item.name === name)
  if (!doc || documentFolder(doc) === folder) return
  emit('move-personal', name, folder)
}

function isFolderOpen(key) {
  if (searchQuery.value) return true
  return !collapsedFolders.value[key]
}

function toggleFolder(key) {
  if (searchQuery.value) return
  collapsedFolders.value = {
    ...collapsedFolders.value,
    [key]: !collapsedFolders.value[key],
  }
}

function setScope(scope) {
  emit('update:activeScope', scope)
}

function formatSyncTime(iso) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

async function toggleCategory(name) {
  if (expandedCategory.value === name && !searchQuery.value) {
    expandedCategory.value = null
    return
  }
  expandedCategory.value = name
  if (!props.categoryDocuments[name]) {
    emit('expand-category', name)
  }
}

function onSync() {
  emit('sync')
}
</script>

<style scoped>
.library-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.library-header {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}

.library-tabs {
  display: flex;
  gap: 4px;
}

.library-tab {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: transparent;
  font-size: 12px;
  cursor: pointer;
  color: var(--text-muted);
}

.library-tab--active {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  border-color: color-mix(in srgb, var(--accent) 40%, var(--border));
  color: var(--text);
}

.library-pane {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.shared-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.sync-meta {
  font-size: 12px;
  color: var(--text-muted);
}

.sync-sha {
  font-family: var(--font-mono);
  margin-left: 4px;
}

.library-hint {
  margin: 0;
  font-size: 12px;
  color: var(--text-muted);
}

.library-error {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--danger);
}

.category-list,
.doc-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.category-item {
  margin-bottom: 4px;
}

.category-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--surface) 50%, transparent);
  font-size: 12px;
  cursor: pointer;
  text-align: left;
}

.category-toggle--current {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  background: color-mix(in srgb, var(--accent) 14%, var(--surface));
}

.category-chevron {
  flex-shrink: 0;
  font-size: 9px;
  transition: transform 0.15s;
  color: var(--text-muted);
}

.category-chevron--open {
  transform: rotate(90deg);
}

.category-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-weight: 500;
}

.category-root {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--accent);
  font-family: var(--font-mono);
}

.category-count {
  flex-shrink: 0;
  margin-left: auto;
  color: var(--text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.doc-list {
  margin: 4px 0 0 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.doc-list--flat {
  margin-left: 0;
}

.doc-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--surface) 50%, transparent);
}

.doc-item[draggable='true'] {
  cursor: grab;
  user-select: none;
}

.doc-item--dragging {
  opacity: 0.45;
}

.doc-item--button {
  width: 100%;
  margin: 0;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.doc-item--button:hover,
.doc-item--button:focus-visible {
  background: color-mix(in srgb, var(--surface) 35%, var(--accent) 12%);
}

.doc-item { flex-wrap: wrap; }
.doc-info {
  flex-basis: 110px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.doc-title {
  max-width: 100%;
  min-width: 0;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.doc-shared-badge {
  font-size: 12px;
  color: var(--accent);
}

.doc-desc {
  max-width: 100%;
  min-width: 0;
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.doc-schema-hint {
  font-size: 12px;
  color: var(--warning, #b8860b);
}

.doc-actions {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}

.doc-loading {
  font-size: 12px;
  color: var(--text-muted);
  padding: 4px 8px;
}

.btn-sm {
  padding: 4px 8px;
  font-size: 12px;
}

.btn-icon {
  min-width: 24px;
  padding: 4px 6px;
  line-height: 1;
}

.personal-toolbar {
  display: flex;
  align-items: center;
}

.folder-create,
.folder-rename {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.folder-rename {
  flex: 1;
}

.folder-create-input {
  flex: 1;
  min-width: 0;
  padding: 5px 8px;
  font-size: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface, #1e1e1e);
  color: var(--text);
}

.folder-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.folder-block--drop > .folder-header .folder-toggle {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, var(--surface));
}

.folder-header {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.folder-toggle {
  flex: 1;
  min-width: 0;
}

.folder-actions {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}

/* ── Search ─────────────────────────────────────────────────────────────── */

.library-search-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.library-search-wrap {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
}

.library-search-icon {
  position: absolute;
  left: 7px;
  font-size: 14px;
  color: var(--text-muted);
  pointer-events: none;
  line-height: 1;
  top: 50%;
  transform: translateY(-50%);
}

.library-search-input {
  width: 100%;
  padding: 5px 28px 5px 24px;
  font-size: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface, #1e1e1e);
  color: var(--text);
  outline: none;
  transition: border-color 0.15s;
}

.library-search-input:focus {
  border-color: color-mix(in srgb, var(--accent) 60%, var(--border));
}

.library-search-input::-webkit-search-cancel-button {
  display: none;
}

.library-search-clear {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  background: none;
  border: none;
  cursor: pointer;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1;
  padding: 2px 4px;
  border-radius: 4px;
}

.library-search-clear:hover {
  color: var(--text);
  background: color-mix(in srgb, var(--border) 40%, transparent);
}

.library-search-count {
  font-size: 12px;
  color: var(--text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}

:deep(.search-highlight) {
  background: color-mix(in srgb, var(--accent, #4a9eff) 30%, transparent);
  color: var(--text);
  border-radius: 2px;
  padding: 0 1px;
  font-style: normal;
}
</style>
