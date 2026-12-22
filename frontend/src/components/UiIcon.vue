<template>
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name]" />
  </svg>
</template>
<script setup>
defineProps({ name: String })
const paths = {
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0',
  import: 'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6',
  format: 'M9 3Q6 3 6 6v3q0 3-3 3 3 0 3 3v3q0 3 3 3M15 3q3 0 3 3v3q0 3 3 3-3 0-3 3v3q0 3-3 3',
  export: 'M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5',
  save: 'M4 3h12l5 5v13H3V3h1M8 3v6h8V3M7 21v-8h10v8',
  panel: 'M3 4h18v16H3zM10 4v16',
  library: 'M3 4v16M7 4v16M11 5v15M15 4l6 15',
  history: 'M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l4 2',
  compare: 'M3 4h7v16H3zM14 4h7v16h-7z',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4',
  more: 'M4 12h1m6.5 0h1m6.5 0h1',
  down: 'M6 9l6 6 6-6',
}
</script>
