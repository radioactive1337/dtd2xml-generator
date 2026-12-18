import { createApp } from 'vue'
import loader from '@monaco-editor/loader'
import { dialogFocus, tabKeys } from './utils/keyboard'
import App from './App.vue'
import router from './router'
import { initTheme } from './composables/useTheme'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-sans/700.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/600.css'
import 'vue-virtual-scroller/dist/vue-virtual-scroller.css'
import './style.css'

loader.config({ paths: { vs: import.meta.env.DEV ? '/node_modules/monaco-editor/min/vs' : '/assets/vs' } })
initTheme()
createApp(App).use(router)
  .directive('dialog-focus', dialogFocus)
  .directive('tab-keys', tabKeys)
  .mount('#app')
