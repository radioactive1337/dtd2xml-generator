import { computed, ref, watch } from 'vue'

export function useAnonymizeNavigation(ctx) {
  const activeTab = ref('prepare')
  const checkTab = ref('queue')
  const view = ref('source')
  let previousStep

  function toggleRules() {
    if (activeTab.value === 'rules') {
      activeTab.value = previousStep
    } else {
      previousStep = activeTab.value
      activeTab.value = 'rules'
    }
  }

  const tabs = computed(() => {
    const stats = ctx.analysis?.stats
    return [
      { id: 'prepare', num: 1, label: 'Подготовка' },
      {
        id: 'check',
        num: 2,
        label: 'Проверка',
        badge: stats?.unclassified_suspicious || '',
        badgeTone: 'warn',
      },
      {
        id: 'result',
        num: 3,
        label: 'Итог',
        badge: ctx.report ? ctx.report.replaced : '',
        badgeTone: ctx.status.tone === 'warning' ? 'warn' : '',
      },
    ]
  })

  // Once a document is loaded, jump to the review step.
  watch(
    () => ctx.analysis,
    (value, prev) => {
      if (value && !prev && activeTab.value === 'prepare') {
        checkTab.value = value.stats.unclassified ? 'queue' : 'findings'
        activeTab.value = 'check'
      }
    },
  )

  watch(
    () => ctx.hasSource,
    (has) => {
      if (!has) {
        view.value = 'source'
        activeTab.value = 'prepare'
      }
    },
  )

  watch(() => ctx.result, (value) => {
    if (!value) view.value = 'source'
  })

  async function run() {
    const ok = await ctx.apply()
    if (ok) {
      view.value = 'result'
      activeTab.value = 'result'
    }
  }

  function openQueue() {
    checkTab.value = 'queue'
    activeTab.value = 'check'
  }

  return { tabs, activeTab, checkTab, view, toggleRules, run, openQueue }
}
