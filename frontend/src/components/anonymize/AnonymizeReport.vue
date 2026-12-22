<template>
  <div class="report">
    <p v-if="ctx.applyError" class="error-msg">{{ ctx.applyError }}</p>
    <p v-if="!report" class="empty">
      {{ ctx.applying ? 'Выполняется анонимизация…' : 'Нажмите «Анонимизировать», чтобы получить результат и отчёт.' }}
    </p>

    <template v-else>
      <div class="status" :class="ctx.resultStale ? 'tone-warning' : 'tone-' + ctx.status.tone" role="status">
        <template v-if="ctx.resultStale">
          <strong>{{ ctx.applying ? 'Анонимизация…' : 'Результат устарел' }}</strong>
          <span>Выдача недоступна до завершения повторной обработки.</span>
        </template>
        <template v-else-if="ctx.status.id === 'needs_review'">
          <strong>{{ ctx.forceHandoff ? 'Выдача разрешена с предупреждениями' : 'Выдача заблокирована' }}</strong>
          <ul class="plain">
            <li v-for="reason in reasons" :key="reason">{{ reason }}</li>
          </ul>
          <button
            v-if="report.unresolved_suspicious"
            type="button"
            :class="primaryAction === 'review' ? 'btn-primary' : 'btn-secondary'"
            @click="$emit('open-queue')"
          >Перейти к проверке</button>
        </template>
        <template v-else>
          <strong>Результат доступен для выдачи</strong>
          <span>Перед использованием проверьте свободный текст и нестандартные поля вручную.</span>
        </template>
      </div>

      <section class="block">
        <h4>Замены</h4>
        <dl class="counts">
          <dt>Значений заменено по категориям</dt>
          <dd>{{ report.replaced }}</dd>
          <dt>Замены в свободном тексте</dt>
          <dd>{{ report.sweep?.replacements ?? 'Нет данных' }}</dd>
          <dt>Значений с заменами в свободном тексте</dt>
          <dd>{{ report.sweep?.values_changed ?? 'Нет данных' }}</dd>

          <dt>Полей без категории</dt>
          <dd>{{ report.unclassified.length }}</dd>
          <dt>Из них подозрительных</dt>
          <dd :class="{ 'warn-text': report.unresolved_suspicious }">{{ report.unresolved_suspicious }}</dd>
        </dl>
        <p v-if="report.unclassified.length" class="hint">В полях без категории тоже возможны замены в тексте.</p>
      </section>

      <section class="block" :class="{ bad: hasLeaks }">
        <h4>
          Контроль утечек:
          <span :class="!hasLeaks ? 'ok-text' : 'warn-text'">
            {{ !hasLeaks ? 'совпадений с известными исходными данными не найдено' : leakCount(report) ? `найдено ${leakCount(report)}` : 'проверка не пройдена' }}
          </span>
        </h4>
        <ul v-if="hasLeaks" class="plain">
          <li v-for="(item, i) in report.leak_check?.items" :key="i">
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

      <details class="details">
        <summary>Подробности замен и настройки</summary>
        <p class="hint">В одном значении может быть несколько текстовых замен.</p>
        <ul v-if="report.by_category?.length || report.comments_removed" class="plain">
          <li v-for="row in report.by_category" :key="row.category">
            {{ row.label }} — {{ row.count }}
          </li>
          <li v-if="report.comments_removed">Удалено комментариев/инструкций: {{ report.comments_removed }}</li>
        </ul>
        <p class="hint">
          Режим замены:
          {{ consistencyLabel }}.
          <template v-if="report.llm?.used">
            ИИ ({{ report.llm.alias }}) нашёл фрагментов: {{ report.llm.entities_found }}.
          </template>
        </p>
      </details>

      <ul v-if="report.warnings.length" class="plain warnings">
        <li v-for="(w, i) in report.warnings" :key="i">{{ w }}</li>
      </ul>

      <div v-if="ctx.status.id === 'needs_review' && !ctx.resultStale" class="strict">
        <p id="handoff-risk">В XML могут остаться персональные данные. Перед выдачей проверьте результат вручную.</p>
        <label class="check">
          <input v-model="ctx.forceHandoff" type="checkbox" aria-describedby="handoff-risk" />
          <span>Разрешить выдачу с предупреждениями</span>
        </label>
      </div>

      <section class="block actions">
        <div class="btns">
          <button
            type="button"
            class="btn-sm"
            :class="primaryAction === 'download' ? 'btn-primary' : 'btn-secondary'"
            :disabled="ctx.handoffBlocked"
            @click="ctx.downloadResult()"
          >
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
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { CONSISTENCY_MODES, leakCount, primaryReportAction } from '../../utils/anonymize'

const props = defineProps({ ctx: { type: Object, required: true } })
defineEmits(['go-to-line', 'open-queue'])

const report = computed(() => props.ctx.report)
const primaryAction = computed(() => primaryReportAction(props.ctx))
const hasLeaks = computed(() => report.value.leak_check?.ok === false || leakCount(report.value) > 0)
const reasons = computed(() => {
  const r = report.value
  const messages = []
  if (r.unresolved_suspicious) {
    messages.push(`Подозрительных полей без решения — ${r.unresolved_suspicious}. Укажите для них категории или отметьте «Не ПДн».`)
  }
  if (hasLeaks.value) messages.push('В результате найдены исходные данные. Проверьте совпадения и правила замены.')
  if (r.unchanged) messages.push(`Не удалось заменить значений — ${r.unchanged}. Проверьте назначенные категории.`)
  if (r.unresolved_free_text) messages.push(`Проверьте свободный текст вручную. Полей — ${r.unresolved_free_text}.`)
  if (r.llm?.incomplete) messages.push('ИИ не смог проверить весь свободный текст. Проверьте его вручную или повторите обработку.')
  return messages.length ? messages : ['Сервер запросил проверку. Сверьте результат с оригиналом.']
})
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

.status button {
  margin-top: 6px;
}

.status .plain,
.status span {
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
  margin: 0 0 6px;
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

.details {
  font-size: 12px;
  line-height: 1.5;
}

.details summary {
  cursor: pointer;
  font-weight: 600;
}

.details[open] summary {
  margin-bottom: 6px;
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
