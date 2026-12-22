<template>
  <div class="document-tabs" @keydown.esc.stop="closeMenu(true)" @dblclick.self="$emit('command', 'new')">
    <button v-if="showPanelToggle" class="tab-tool sidebar-toggle" type="button" aria-label="Боковая панель"
            aria-controls="generator-sidebar" :aria-expanded="panelVisible" aria-keyshortcuts="Control+b"
            :title="panelVisible ? 'Скрыть боковую панель (Ctrl+B)' : 'Показать боковую панель (Ctrl+B)'"
            @click="$emit('toggle-panel')">
      <UiIcon name="panel" />
    </button>
    <div ref="strip" class="document-tab-strip" role="tablist" aria-label="Документы XML"
         @wheel="scrollTabs" @dblclick.self="$emit('command', 'new')">
      <div v-for="tab in tabs" :key="tab.id" class="document-tab" :class="{ active: tab.id === activeId }"
           :draggable="editing !== tab.id" @dragstart="startDrag($event, tab.id)"
           @dragover.prevent @drop.prevent="dropTab($event, tab.id)"
           @contextmenu.prevent="openMenu(tab.id, $event)"
           @auxclick.middle.prevent="$emit('command', 'close', tab.id)">
        <form v-if="editing === tab.id" @submit.prevent="rename(tab.id)">
          <input ref="editInput" v-model="draftLabel" aria-label="Подпись вкладки"
                 @blur="rename(tab.id)" @keydown.esc.stop.prevent="cancelRename(tab.id)" />
        </form>
        <button v-else :ref="el => rememberButton(tab.id, el)" type="button" role="tab"
                :aria-selected="tab.id === activeId" :tabindex="tab.id === activeId ? 0 : -1"
                class="tab-title" :title="tooltip(tab)" :aria-label="tooltip(tab)"
                @click="$emit('select', tab.id)" @dblclick.stop="startRename(tab)"
                @keydown="onTabKeydown($event, tab.id)">
          <span v-if="tab.pinned" aria-hidden="true">⌖</span>
          <span v-if="tab.busy" class="tab-busy" aria-hidden="true">⟳</span>
          <span v-if="tab.dirty" class="tab-dirty" aria-hidden="true"></span>
          <span class="tab-name">{{ tab.label }}</span>
        </button>
        <button class="tab-icon" type="button" title="Команды вкладки" :aria-label="'Команды вкладки ' + tab.label"
                aria-haspopup="menu" :aria-expanded="menu?.kind === 'commands' && menu.id === tab.id"
                @click.stop="openMenu(tab.id, $event)">⋯</button>
        <button class="tab-icon tab-close" type="button" title="Закрыть" :aria-label="'Закрыть ' + tab.label"
                @click.stop="$emit('command', 'close', tab.id)">×</button>
      </div>
    </div>
    <button class="tab-tool" type="button" title="Новая вкладка" aria-label="Новая вкладка"
            @click="$emit('command', 'new')">+</button>
    <button class="tab-tool" type="button" title="Все вкладки" aria-label="Все вкладки"
            aria-haspopup="menu" :aria-expanded="menu?.kind === 'list'"
            @click="openList">▾</button>

    <Teleport to="body">
      <div v-if="menu" ref="menuElement" class="document-tab-menu" :class="{ 'document-tab-list-menu': menu.kind === 'list' }"
           role="menu" :style="menuStyle"
           @keydown="onMenuKeydown">
        <template v-if="menu.kind === 'list'">
          <button v-for="tab in tabs" :key="tab.id" type="button" role="menuitem"
                  :title="tooltip(tab)" @click="selectFromList(tab.id)">
            {{ tab.id === activeId ? '✓ ' : '' }}{{ tab.label }}
          </button>
        </template>
        <template v-else>
          <template v-for="group in commands" :key="group[0][0]">
            <button v-for="[id, label] in group" :key="id" type="button" role="menuitem"
                    @click="runCommand(id)">{{ label }}</button>
          </template>
        </template>
      </div>
    </Teleport>
  </div>
</template>

<script>
export function isRepeatedMenuClick(menu, kind, id, eventType) {
  return eventType === 'click' && menu?.kind === kind && (kind === 'list' || menu.id === id)
}
</script>

<script setup>
import { computed, nextTick, onDeactivated, ref, watch } from 'vue'
import { onClickOutside } from '@vueuse/core'
import UiIcon from '../UiIcon.vue'
import { navigationIndex } from '../../utils/keyboard'

const props = defineProps({
  tabs: { type: Array, required: true },
  activeId: { type: String, required: true },
  showPanelToggle: Boolean,
  panelVisible: Boolean,
})
const emit = defineEmits(['select', 'command', 'move', 'rename', 'toggle-panel'])
const strip = ref(null)
const menuElement = ref(null)
const menu = ref(null)
const editing = ref('')
const editInput = ref([])
const draftLabel = ref('')
const menuStyle = ref({})
const buttons = new Map()
let menuTrigger = null
let dragged = ''

const commands = computed(() => {
  const pinned = props.tabs.find(tab => tab.id === menu.value?.id)?.pinned
  return [
    [['new', 'Новая вкладка'], ['duplicate', 'Дублировать вкладку'], ['rename', 'Переименовать вкладку'], ['pin', pinned ? 'Открепить вкладку' : 'Закрепить вкладку']],
    [['save', 'Сохранить'], ['save-as', 'Сохранить как…'], ['save-all', 'Сохранить все']],
    [['close', 'Закрыть'], ['close-others', 'Закрыть остальные'], ['close-right', 'Закрыть справа'], ['close-clean', 'Закрыть сохранённые'], ['close-all', 'Закрыть все']],
  ]
})

function rememberButton(id, element) {
  if (element) buttons.set(id, element)
  else buttons.delete(id)
}

function tooltip(tab) {
  return [tab.label, tab.origin, tab.pinned && 'Закреплена', tab.dirty && 'Изменён', tab.busy && 'Заполнение'].filter(Boolean).join(' · ')
}

function ensureActiveVisible() {
  const button = buttons.get(props.activeId)
  const tab = button?.closest('.document-tab')
  if (!strip.value || !tab) return
  const host = strip.value.getBoundingClientRect()
  const item = tab.getBoundingClientRect()
  if (item.left < host.left) strip.value.scrollLeft -= host.left - item.left
  if (item.right > host.right) strip.value.scrollLeft += item.right - host.right
}

watch(() => [props.activeId, props.tabs], ensureActiveVisible, { flush: 'post' })
watch(strip, (element, _, cleanup) => {
  if (!element || typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(ensureActiveVisible)
  observer.observe(element)
  cleanup(() => observer.disconnect())
}, { flush: 'post' })

function scrollTabs(event) {
  const list = strip.value
  if (list.scrollWidth <= list.clientWidth) return
  if (event.cancelable) event.preventDefault()
  list.scrollLeft += event.deltaX || event.deltaY
}

function onTabKeydown(event, id) {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault()
    openMenu(id, event)
    return
  }
  const index = props.tabs.findIndex(tab => tab.id === id)
  const target = navigationIndex(event.key, index, props.tabs.length)
  if (target == null) return
  event.preventDefault()
  const tab = props.tabs[target]
  emit('select', tab.id)
  buttons.get(tab.id)?.focus()
}

async function showMenu(kind, id, event) {
  if (isRepeatedMenuClick(menu.value, kind, id, event.type)) return closeMenu(true)
  menuTrigger = event.currentTarget.closest('button') || buttons.get(id)
  const bounds = event.currentTarget.getBoundingClientRect()
  const point = event.type === 'contextmenu' && event.clientX
  const left = point ? event.clientX : bounds.left
  const top = point ? event.clientY : bounds.bottom + 2
  menuStyle.value = { visibility: 'hidden' }
  menu.value = { kind, id }
  await nextTick()
  const element = menuElement.value
  if (!element) return
  menuStyle.value = {
    left: Math.max(4, Math.min(left, window.innerWidth - element.offsetWidth - 4)) + 'px',
    top: Math.max(4, Math.min(top, window.innerHeight - element.offsetHeight - 4)) + 'px',
  }
  element.querySelector('button')?.focus()
}

function openMenu(id, event) { return showMenu('commands', id, event) }
function openList(event) { return showMenu('list', props.activeId, event) }

function closeMenu(restoreFocus = false) {
  if (!menu.value) return
  menu.value = null
  if (restoreFocus) (menuTrigger?.isConnected ? menuTrigger : buttons.get(props.activeId))?.focus()
  menuTrigger = null
}

function onMenuKeydown(event) {
  if (event.key === 'Escape' || event.key === 'Tab') {
    if (event.key === 'Escape') event.preventDefault()
    closeMenu(true)
    return
  }
  const items = [...menuElement.value.querySelectorAll('button')]
  const index = items.indexOf(document.activeElement)
  const target = navigationIndex(event.key, index, items.length, true)
  if (target == null) return
  event.preventDefault()
  items[target]?.focus()
}

function selectFromList(id) {
  closeMenu()
  emit('select', id)
  buttons.get(id)?.focus()
}

function runCommand(command) {
  const id = menu.value.id
  closeMenu(true)
  if (command === 'rename') startRename(props.tabs.find(tab => tab.id === id))
  else emit('command', command, id)
}

async function startRename(tab) {
  if (!tab) return
  draftLabel.value = tab.label
  editing.value = tab.id
  await nextTick()
  editInput.value[0]?.focus()
  editInput.value[0]?.select()
}

function rename(id) {
  if (editing.value !== id) return
  if (draftLabel.value.trim()) emit('rename', id, draftLabel.value.trim())
  cancelRename(id)
}

async function cancelRename(id) {
  editing.value = ''
  await nextTick()
  buttons.get(id)?.focus()
}

function startDrag(event, id) {
  dragged = id
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', '')
}

function dropTab(event, id) {
  const bounds = event.currentTarget.getBoundingClientRect()
  if (dragged) emit('move', dragged, id, event.clientX > bounds.left + bounds.width / 2)
  dragged = ''
}

onClickOutside(menuElement, () => closeMenu(), {
  ignore: ['.document-tabs [aria-haspopup="menu"]'],
})
onDeactivated(() => closeMenu())
</script>

<style scoped>
.sidebar-toggle {
  display: grid;
  place-items: center;
  position: relative;
  margin-inline: 4px 13px;
}

.sidebar-toggle::after {
  content: '';
  position: absolute;
  inset-block: 6px;
  inset-inline-end: -7px;
  width: 1px;
  background: color-mix(in srgb, var(--text-muted) 55%, var(--border));
  pointer-events: none;
}
</style>
