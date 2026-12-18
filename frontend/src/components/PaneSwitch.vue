<template>
  <div class="pane-switch" aria-label="Рабочая область" role="group">
    <button :aria-pressed="!modelValue" @click="$emit('update:modelValue', false)">Настройки</button>
    <button :aria-pressed="modelValue" @click="$emit('update:modelValue', true)">XML</button>
  </div>
</template>
<script setup>
defineProps({ modelValue: Boolean })
defineEmits(['update:modelValue'])
</script>
