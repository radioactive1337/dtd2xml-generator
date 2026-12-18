<template>
  <dialog ref="dialog" aria-labelledby="dialog-title" @cancel.prevent="finish(false)">
    <form v-if="form?.write" @submit.prevent="submit(false)">
      <h2 id="dialog-title">Сохранить в библиотеку</h2>
      <label>Имя документа
        <input ref="nameField" v-model="form.name" required autofocus :disabled="busy" @input="conflict = null" />
      </label>
      <label>Описание
        <input v-model="form.description" :disabled="busy" />
      </label>
      <label>Папка
        <select v-model="form.folder" :disabled="busy">
          <option value="">Без группы</option>
          <option v-for="f in form.folders" :key="f">{{ f }}</option>
        </select>
      </label>
      <p v-if="conflict" role="alert">«{{ conflict.name }}» уже есть в папке «{{ conflict.folder || 'Без группы' }}». Измените имя или замените документ.</p>
      <p v-if="form.error" role="alert">{{ form.error }}</p>
      <footer>
        <button type="button" class="btn-secondary" :disabled="busy" @click="finish(false)">Отмена</button>
        <button v-if="conflict" type="button" class="btn-primary" :disabled="busy" @click="submit(true)">Заменить</button>
        <button v-else class="btn-primary" :disabled="busy || !form.name.trim()">Сохранить</button>
      </footer>
    </form>
    <section v-else-if="form">
      <h2 id="dialog-title">{{ form.action }}?</h2>
      <p v-if="form.dirty">В редакторе есть несохранённые изменения. Сохранить их перед продолжением?</p>
      <p v-if="form.reset">XML, настройки сборки и заполнения будут сброшены. История, документы, DTD и пресеты сохранятся.</p>
      <footer>
        <button class="btn-secondary" autofocus @click="finish(false)">Отмена</button>
        <button class="btn-secondary" @click="finish('discard')">{{ form.dirty ? 'Продолжить без сохранения' : 'Сбросить' }}</button>
        <button v-if="form.dirty && form.canSave" class="btn-primary" @click="finish('save')">Сохранить</button>
      </footer>
    </section>
  </dialog>
  <div v-if="message" class="notification" role="status">{{ message }}</div>
</template>

<script setup>
import { ref, nextTick, onBeforeUnmount } from 'vue'

const dialog = ref(null)
const nameField = ref(null)
const form = ref(null)
const conflict = ref(null)
const busy = ref(false)
const message = ref('')
let resolveDialog
let timer

function notify(text) {
  clearTimeout(timer)
  message.value = text
  timer = setTimeout(() => { message.value = '' }, 5000)
}

function open(options) {
  if (resolveDialog) return false
  form.value = options
  conflict.value = null
  return new Promise(resolve => {
    resolveDialog = resolve
    nextTick(() => {
      dialog.value?.showModal()
      nameField.value?.select()
    })
  })
}

function finish(value) {
  if (busy.value) return
  dialog.value?.close()
  form.value = null
  resolveDialog?.(value)
  resolveDialog = null
}

async function submit(replace) {
  if (busy.value || (conflict.value && !replace)) return
  busy.value = true
  form.value.error = ''
  try {
    const { name, description, folder, write } = form.value
    const saved = await write({ name: name.trim(), description, folder }, replace)
    busy.value = false
    finish(saved)
  } catch (e) {
    if (e.response?.status === 409) conflict.value = e.response.data.detail
    else if (form.value) {
      conflict.value = null
      form.value.error = e.message
    }
  } finally {
    busy.value = false
  }
}

onBeforeUnmount(() => {
  clearTimeout(timer)
  busy.value = false
  finish(false)
})
defineExpose({ open, notify })
</script>

<style scoped>
dialog {
  margin: auto;
  width: min(460px, 95vw);
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 18px;
  overflow-wrap: anywhere;
}
dialog::backdrop { background: #0007; }
form, section, label { display: grid; gap: 12px; min-width: 0; }
label { gap: 4px; font-size: 13px; }
h2 { font-size: 16px; }
footer { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
[role=alert] { color: var(--danger); }
.notification {
  position: fixed;
  bottom: 122px;
  pointer-events: none;
  right: 12px;
  max-width: 90vw;
  padding: 10px 14px;
  background: var(--surface);
  border: 1px solid var(--border);
  box-shadow: 0 3px 14px #0003;
  z-index: 300;
}
</style>
