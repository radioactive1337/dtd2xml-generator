<template>
  <dialog ref="dialog" aria-labelledby="dialog-title" @cancel.prevent="finish(false)">
    <section v-if="form?.versionConflict" aria-labelledby="dialog-title">
      <h2 id="dialog-title">Документ изменился в библиотеке</h2>
      <p role="alert">«{{ form.versionConflict.name }}» был изменён после открытия. Сохраните черновик под другим именем или подтвердите замену текущей версии.</p>
      <p v-if="form.error" role="alert">{{ form.error }}</p>
      <footer>
        <button class="btn-secondary" autofocus :disabled="busy" @click="finish(false)">Отмена</button>
        <button class="btn-secondary" :disabled="busy" @click="finish('save-as')">Сохранить как…</button>
        <button class="btn-primary" :disabled="busy" @click="submit(true)">Заменить версию</button>
      </footer>
    </section>
    <form v-else-if="form?.write" @submit.prevent="submit(false)">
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
        <button v-if="form.openRecord" type="button" class="btn-secondary" @click="switchToRecord">Перейти к вкладке</button>
        <button v-if="conflict" type="button" class="btn-primary" :disabled="busy" @click="submit(true)">Заменить</button>
        <button v-else class="btn-primary" :disabled="busy || !form.name.trim()">Сохранить</button>
      </footer>
    </form>
    <section v-else-if="form?.documents">
      <h2 id="dialog-title">{{ form.action }}?</h2>
      <ul class="close-documents">
        <li v-for="doc in form.documents" :key="doc.id">
          <label v-if="doc.dirty && doc.canSave" class="close-document">
            <input v-model="selected" type="checkbox" :value="doc.id" />
            <span>{{ doc.label }}</span>
          </label>
          <span v-else>{{ doc.label }}</span>
          <small v-if="doc.filling">Заполнение остановится при закрытии</small>
          <small v-if="doc.dirty && !doc.canSave">Изменения пустого XML будут отброшены</small>
        </li>
      </ul>
      <footer>
        <button class="btn-secondary" autofocus @click="finish(false)">Отмена</button>
        <button class="btn-secondary" @click="finish({ selected: [] })">Не сохранять</button>
        <button v-if="selected.length" class="btn-primary" @click="finish({ selected })">Сохранить выбранные</button>
      </footer>
    </section>
    <section v-else-if="form">
      <h2 id="dialog-title">{{ form.action }}?</h2>
      <p v-if="form.reset">Настройки сборки и заполнения этой вкладки вернутся к начальным значениям. XML и все правки останутся в редакторе.</p>
      <p v-else-if="form.clean">Новая сборка заменит XML в редакторе. Сохранить текущий документ перед заменой?</p>
      <p v-else>В редакторе есть несохранённые изменения. Сохранить их перед продолжением?</p>
      <footer>
        <button class="btn-secondary" autofocus @click="finish(false)">Отмена</button>
        <button v-if="form.reset" class="btn-primary" @click="finish('reset')">Сбросить</button>
        <template v-else>
          <button class="btn-secondary" @click="finish('discard')">Продолжить без сохранения</button>
          <button v-if="form.canSave" class="btn-primary" @click="finish('save')">Сохранить</button>
        </template>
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
const selected = ref([])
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
  selected.value = options.documents?.filter(doc => doc.dirty && doc.canSave).map(doc => doc.id) ?? []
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
    const { name, description, folder, write, versionConflict, fields } = form.value
    const shown = versionConflict || conflict.value
    const saved = await write(
      fields || { name: replace && shown?.name ? shown.name : name.trim(), description, folder },
      replace, shown?.content_version,
    )
    busy.value = false
    finish(saved)
  } catch (e) {
    if (e.openRecord && form.value) {
      conflict.value = null
      form.value.error = e.message + '. Выберите другое имя или перейдите к открытой вкладке.'
      form.value.openRecord = e.openRecord
    } else if (e.response?.status === 409 && e.response.data.detail?.code === 'document_version_conflict') {
      form.value.versionConflict = e.response.data.detail
      form.value.fields = form.value.fields || {
        name: form.value.versionConflict.name, description: form.value.description, folder: form.value.versionConflict.folder,
      }
    } else if (e.response?.status === 409) conflict.value = e.response.data.detail
    else if (form.value?.stopOnError) {
      busy.value = false
      notify(e.message)
      finish(false)
    }
    else if (form.value) {
      conflict.value = null
      form.value.error = e.message
    }
  } finally {
    busy.value = false
  }
}

function switchToRecord() {
  form.value?.openRecord?.()
  finish(false)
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
.close-documents { list-style: none; padding: 0; margin: 0; max-height: 45vh; overflow: auto; }
.close-documents li { padding: 6px 0; border-bottom: 1px solid var(--border); }
.close-document { display: flex; align-items: center; gap: 8px; }
.close-documents small { display: block; color: var(--text-muted); }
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
