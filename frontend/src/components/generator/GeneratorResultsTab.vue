<template>
  <section class="results">
    <h3 role="status" :class="{ success: validationResult?.valid, danger: validationFailure || validationResult?.valid === false }">
      {{ validationStatus }}
      <template v-if="errors.length"> · {{ formatErrors(errors.length) }}</template>
    </h3>
    <p v-if="validationFailure" class="danger">{{ validationFailure }}</p>
    <p v-if="xmlSyncHint" class="danger">{{ xmlSyncHint }}</p>
    <p v-if="buildInfo">{{ formatNodes(buildInfo.node_count) }}</p>
    <article v-for="(err, i) in errors" :key="i">
      <button v-if="err.line > 0" class="validation-error-link" @click="$emit('go-to-error', err)">
        Строка {{ err.line }}<template v-if="err.column > 0">, столбец {{ err.column }}</template>
      </button>
      <p>{{ explainDiagnostic(err.message) }}</p>
      <details>
        <summary>Технические подробности</summary>
        <code>{{ err.message }}</code>
      </details>
    </article>
    <template v-if="buildInfo?.warnings?.length">
      <h3>{{ formatWarnings(buildInfo.warnings.length) }}</h3>
      <p v-for="(warning, i) in buildInfo.warnings" :key="i" class="warn">{{ warning }}</p>
    </template>
  </section>
</template>

<script setup>
import { computed } from 'vue'
import { formatErrors, formatNodes, formatWarnings } from '../../utils/ruPlural'
import { explainDiagnostic } from '../../utils/diagnostics'
const props = defineProps({
  validationResult: Object,
  validationStatus: String,
  validationFailure: String,
  xmlSyncHint: String,
  buildInfo: Object,
})
defineEmits(['go-to-error'])
const errors = computed(() => props.validationResult?.errors || [])
</script>

<style scoped>
.results { line-height: 1.5; overflow-wrap: anywhere; }
article { border-top: 1px solid var(--border); padding: 10px 0; margin-top: 8px; }
.validation-error-link { background: transparent; padding: 0; color: var(--accent); font-size: 13px; }
.validation-error-link:hover { text-decoration: underline; }
details { margin-top: 4px; font-size: 12px; color: var(--text-muted); }
summary { cursor: pointer; }
code { font-family: var(--font-mono); }
.danger { color: var(--danger); }
.warn { color: var(--warning); }
.success { color: var(--success); }
</style>
