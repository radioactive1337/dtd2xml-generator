<template>
  <div class="report">
    <p v-if="ctx.applyError" class="error-msg">{{ ctx.applyError }}</p>
    <p v-if="!report" class="empty">
      {{ ctx.applying ? 'Выполняется анонимизация…' : 'Нажмите «Анонимизировать», чтобы получить результат и отчёт.' }}
    </p>

    <template v-else>
      <div class="status" :class="`tone-${ctx.status.tone}`">
        <strong>{{ ctx.status.label }}</strong>
        <span v-if="ctx.resultStale" class="stale">
          Настройки или решения изменились после запуска — запустите анонимизацию заново.
        </span>
      </div>

      <section class="block">
        <h4>Замены</h4>
        <dl class="counts">
          <dt>Значений заменено по категориям</dt>
          <dd>{{ report.replaced }}</dd>
          <dt>Замен в тексте</dt>
          <dd>{{ report.sweep?.replacements ?? 'Нет данных' }}</dd>
          <dt>Значений с заменами в тексте</dt>
          <dd>{{ report.sweep?.values_changed ?? 'Нет данных' }}</dd>
        </dl>
        <p class="hint">В одном значении может быть несколько текстовых замен.</p>
        <ul v-if="report.by_category?.length || report.comments_removed" class="plain">
          <li v-for="row in report.by_category" :key="row.category">
            {{ row.label }} — {{ row.count }}
          </li>
          <li v-if="report.comments_removed">Удалено комментариев/инструкций: {{ report.comments_removed }}</li>
        </ul>
        <p class="hint">
          Режим согласованности:
          {{ consistencyLabel }}.
          <template v-if="report.llm?.used">
            ИИ ({{ report.llm.alias }}) нашёл фрагментов: {{ report.llm.entities_found }}.
          </template>
        </p>
      </section>

      <section class="block">
        <dl class="counts">
          <dt>Полей без категории</dt>
          <dd>{{ report.unclassified.length }}</dd>
          <dt>Из них подозрительных</dt>
          <dd :class="{ 'warn-text': report.unresolved_suspicious }">{{ report.unresolved_suspicious }}</dd>
        </dl>
        <template v-if="report.unresolved_suspicious || report.unclassified.length">
          <p class="hint">Даже без категории в поле могли измениться отдельные фрагменты текста. Проверьте результат.</p>
          <button type="button" class="btn-secondary btn-sm" @click="$emit('open-queue')">Перейти к проверке</button>
        </template>
      </section>

      <section class="block" :class="{ bad: !report.leak_check.ok }">
        <h4>
          Контроль утечек:
          <span :class="report.leak_check.ok ? 'ok-text' : 'warn-text'">
            {{ report.leak_check.ok ? 'совпадений с известными исходными данными не найдено' : `найдено ${report.leak_check.items.length}` }}
          </span>
        </h4>
        <ul v-if="!report.leak_check.ok" class="plain">
          <li v-for="(item, i) in report.leak_check.items" :key="i">
            <code>{{ item.path }}@{{ item.attr === '#text' ? 'текст' : item.attr }}</code>
            <button v-if="item.line" type="button" class="line-link" @click="$emit('go-to-line', item.line)">
              стр. {{ item.line }}
            </button>
            <span class="hint"> ({{ item.action === 'keep' ? 'оставлено правилом' : item.action }})</span>
          </li>
        </ul>
      </section>

      <section v-if="report.validation" class="block">
        <h4>Проверка результата</h4>
        <ul class="plain">
          <li :class="report.validation.dtd.valid_after ? 'ok-text' : 'warn-text'">
            DTD: {{ report.validation.dtd.valid_after ? 'документ валиден' : 'есть ошибки' }}
            <span v-if="report.validation.dtd.valid_before !== report.validation.dtd.valid_after" class="hint">
              (до замены: {{ report.validation.dtd.valid_before ? 'валиден' : 'ошибки' }})
            </span>
          </li>
          <li
            v-for="(e, i) in report.validation.dtd.errors_after"
            :key="`d${i}`"
            class="err"
          >
            <button v-if="e.line" type="button" class="line-link" @click="$emit('go-to-line', e.line)">стр. {{ e.line }}</button>
            {{ e.message }}
          </li>
          <li :class="report.validation.rules.new_errors.length ? 'warn-text' : 'ok-text'">
            Правила атрибутов: новых нарушений —
            {{ report.validation.rules.new_errors.length }}
          </li>
          <li v-for="(e, i) in report.validation.rules.new_errors" :key="`r${i}`" class="err">
            <button v-if="e.line" type="button" class="line-link" @click="$emit('go-to-line', e.line)">стр. {{ e.line }}</button>
            {{ e.path }}@{{ e.attr }}: {{ e.message }}
          </li>
        </ul>
      </section>

      <ul v-if="report.warnings.length" class="plain warnings">
        <li v-for="(w, i) in report.warnings" :key="i">{{ w }}</li>
      </ul>

      <div v-if="ctx.status.id === 'needs_review' && !ctx.resultStale" class="strict">
        <strong>{{ ctx.forceHandoff ? 'Выдача подтверждена' : 'Выдача заблокирована' }}</strong>
        <ul class="plain">
          <li v-if="report.unresolved_suspicious">Подозрительные поля — {{ report.unresolved_suspicious }}</li>
          <li v-if="!report.leak_check.ok">Найдены исходные данные в результате</li>
          <li v-if="report.unchanged">Не удалось заменить значений — {{ report.unchanged }}</li>
          <li v-if="report.unresolved_free_text">Свободный текст требует проверки. Полей — {{ report.unresolved_free_text }}</li>
          <li v-if="report.llm?.incomplete">ИИ не смог проверить весь свободный текст</li>
        </ul>
        <label class="check">
          <input v-model="ctx.forceHandoff" type="checkbox" />
          <span>Всё равно выдать результат (я понимаю риск)</span>
        </label>
      </div>

      <section class="block actions">
        <h4>Результат</h4>
        <div class="btns">
          <button type="button" class="btn-primary btn-sm" :disabled="ctx.handoffBlocked" @click="ctx.downloadResult()">
            Скачать .xml
          </button>
          <button type="button" class="btn-secondary btn-sm" :disabled="ctx.handoffBlocked" @click="ctx.copyResult()">
            Копировать
          </button>
          <button type="button" class="btn-secondary btn-sm" :disabled="ctx.handoffBlocked" @click="openSave">
            Сохранить в библиотеку
          </button>
          <button type="button" class="btn-secondary btn-sm" :disabled="ctx.handoffBlocked" @click="ctx.openInGenerator()">
            Открыть в Генераторе
          </button>
        </div>
        <p v-if="ctx.actionMessage" class="hint ok-text">{{ ctx.actionMessage }}</p>
        <p class="review">
          Автоматическая анонимизация не гарантирует полноты: просмотрите результат перед использованием в
          тестовой среде — в первую очередь свободный текст и нестандартные поля.
        </p>
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { CONSISTENCY_MODES } from '../../utils/anonymize'

const props = defineProps({ ctx: { type: Object, required: true } })
defineEmits(['go-to-line', 'open-queue'])

const report = computed(() => props.ctx.report)
const consistencyLabel = computed(
  () => CONSISTENCY_MODES.find((m) => m.id === report.value?.consistency)?.label || '',
)

function openSave() {
  const name = props.ctx.sourceName.replace(/\.xml$/i, '') || report.value?.root_element || 'document'
  props.ctx.saveResultToLibrary({ name: name + '-anon' })
}
</script>

<style scoped>
.report {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.empty,
.hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-muted);
}

.status {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  font-size: 13px;
}

.tone-success {
  border-color: color-mix(in srgb, var(--success) 45%, var(--border));
  background: color-mix(in srgb, var(--success) 10%, transparent);
  color: var(--success);
}

.tone-warning {
  border-color: color-mix(in srgb, var(--warning) 45%, var(--border));
  background: color-mix(in srgb, var(--warning) 10%, transparent);
  color: var(--warning);
}

.stale {
  font-size: 12px;
  color: var(--text);
}

.block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.block.bad {
  padding: 8px 10px;
  border-radius: var(--radius);
  border: 1px solid color-mix(in srgb, var(--warning) 45%, var(--border));
}

.counts {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 5px 12px;
  margin: 0;
  font-size: 13px;
}

.counts dd {
  margin: 0;
  text-align: right;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

h4 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.plain {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}

.plain code {
  font-family: var(--font-mono);
  font-size: 12px;
}

.err {
  color: var(--danger);
}

.warnings {
  color: var(--warning);
}

.ok-text {
  color: var(--success);
}

.warn-text {
  color: var(--warning);
  font-weight: 500;
}

.strict {
  padding: 10px 12px;
  border-radius: var(--radius);
  border: 1px solid color-mix(in srgb, var(--danger) 45%, var(--border));
  background: color-mix(in srgb, var(--danger) 8%, transparent);
  font-size: 12px;
  line-height: 1.45;
}

.strict p {
  margin: 0 0 8px;
}

.check {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--text);
  cursor: pointer;
}

.check input {
  width: 14px;
  min-width: 14px;
  height: 14px;
  margin: 0;
  padding: 0;
  accent-color: var(--accent);
}

.btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.btn-sm {
  padding: 5px 10px;
  font-size: 12px;
}

.save {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface2);
}

.review {
  margin: 0;
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.45;
  border-radius: var(--radius);
  background: var(--surface2);
  color: var(--text-muted);
}

.line-link {
  padding: 0;
  background: none;
  border: none;
  font-size: 12px;
  color: var(--accent);
  text-decoration: underline;
}
</style>
