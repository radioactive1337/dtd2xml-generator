<template>
  <div class="app">
    <header class="app-header">
      <span class="logo" aria-label="Генератор XML">XML</span>
      <nav v-if="user" aria-label="Разделы">
        <router-link to="/">Генерация</router-link>
        <router-link to="/anonymize">Анонимизация</router-link>
      </nav>
      <div ref="menus" class="nav-meta" @keydown.esc="closeMenu" @focusout="onFocusOut">
        <div v-if="user && resources.length" class="dropdown">
          <button ref="resourceBtn" :aria-expanded="menu === 'links'" @click="toggle('links')">
            Ресурсы <UiIcon name="down" />
          </button>
          <div v-if="menu === 'links'" class="popup" @click="closeMenu">
            <a v-for="[title, url] in resources" :key="title" :href="url" target="_blank" rel="noopener noreferrer">{{ title }} ↗</a>
          </div>
        </div>
          <button
            type="button"
            class="nav-icon-btn"
            :title="isDark ? 'Светлая тема' : 'Тёмная тема'"
            :aria-label="isDark ? 'Включить светлую тему' : 'Включить тёмную тему'"
            @click="toggleTheme"
          >
            <svg
              v-if="isDark"
              class="theme-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2.5v2.25" />
              <path d="M12 19.25v2.25" />
              <path d="M4.93 4.93l1.59 1.59" />
              <path d="M17.48 17.48l1.59 1.59" />
              <path d="M2.5 12h2.25" />
              <path d="M19.25 12h2.25" />
              <path d="M4.93 19.07l1.59-1.59" />
              <path d="M17.48 6.52l1.59-1.59" />
            </svg>
            <svg
              v-else
              class="theme-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
            </svg>
          </button>
        <div v-if="user" class="dropdown">
          <button ref="profileBtn" :aria-expanded="menu === 'profile'" aria-label="Профиль" @click="toggle('profile')">
            <UiIcon name="user" /><span class="username">{{ user.display_name }}</span><UiIcon name="down" />
          </button>
          <div v-if="menu === 'profile'" class="popup" @click="closeMenu">
            <strong>{{ user.display_name }}</strong>
            <router-link to="/settings">Настройки</router-link>
            <router-link v-if="isAdmin" to="/admin">Администрирование</router-link>
            <button class="logout" @click="handleLogout">Выйти</button>
          </div>
        </div>
      </div>
    </header>
    <p v-if="logoutNotice" class="logout-notice" role="alert">{{ logoutNotice }}</p>
    <DocumentDialogs v-if="user" :key="user.id" ref="documentDialogs" />
    <main class="app-main">
      <div class="route-wrapper">
        <router-view v-slot="{ Component, route }">
          <component v-if="route.meta.public" :is="Component" />
          <template v-else-if="user">
            <GeneratorView v-show="route.name === 'generator'" :key="user.id" :active="route.name === 'generator'" />
            <keep-alive :key="user.id" include="AnonymizeView">
              <component v-if="route.name !== 'generator'" :is="Component" />
            </keep-alive>
          </template>
        </router-view>
      </div>
    </main>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { onClickOutside } from '@vueuse/core'
import UiIcon from './components/UiIcon.vue'
import DocumentDialogs from './components/DocumentDialogs.vue'
import GeneratorView from './views/GeneratorView.vue'
import { documentDialogs, logoutNotice } from './composables/documentDialogs'
import { useRouter } from 'vue-router'
import { useTheme } from './composables/useTheme'
import { useAuth } from './composables/useAuth'

const { isDark, toggleTheme } = useTheme()
const { user, isAdmin, logout } = useAuth()
const router = useRouter()

const resources = [
  ['Утилита 1', import.meta.env.VITE_UTIL_1_URL],
  ['Утилита 2', import.meta.env.VITE_UTIL_2_URL],
  ['Документация DTD', import.meta.env.VITE_DTD_DOC_URL],
].filter(([, url]) => /^https?:\/\//i.test(url))
const menus = ref(null)
const profileBtn = ref(null)
const resourceBtn = ref(null)
const menu = ref('')
function toggle(name) {
  menu.value = menu.value === name ? '' : name
}
function closeMenu() {
  if (menu.value) (menu.value === 'links' ? resourceBtn : profileBtn).value?.focus()
  menu.value = ''
}
function onFocusOut(event) {
  if (event.relatedTarget && !menus.value.contains(event.relatedTarget)) menu.value = ''
}
onClickOutside(menus, () => { menu.value = '' })

async function handleLogout() {
  try {
    if (!await logout()) return
  } finally {
    if (!user.value) await router.replace('/login')
  }
}
</script>

<style scoped>
.app, .app-main, .route-wrapper { display: flex; flex-direction: column; min-height: 0; flex: 1; }
.app { height: 100dvh; overflow: hidden; }
.app-header, nav, .nav-meta, button { display: flex; align-items: center; }
.app-header {
  gap: 16px;
  padding: 0 12px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}
.logo {
  background: var(--primary);
  color: white;
  padding: 3px 6px;
  font: 600 13px var(--font-mono);
  border-radius: 3px;
}
nav a, button, .popup a {
  text-decoration: none;
  color: var(--text-muted);
  padding: 6px 10px;
  background: transparent;
  gap: 6px;
}
nav a { line-height: 28px; border-bottom: 2px solid transparent; }
nav a.router-link-active { border-color: var(--accent); color: var(--text); }
button:hover, a:hover { background: var(--border); color: var(--text); }
.nav-meta { margin-left: auto; gap: 4px; }
.theme-icon { width: 17px; height: 17px; }
.dropdown { position: relative; }
.username { max-width: 145px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.popup {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 250;
  display: grid;
  padding: 4px;
  min-width: 198px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 5px 16px #0003;
}
.popup a { color: var(--text); }
.popup strong { padding: 8px 10px; max-width: 220px; overflow-wrap: anywhere; border-bottom: 1px solid var(--border); }
.logout { color: var(--danger); }
.logout-notice { margin: 0; padding: 8px 12px; color: var(--danger); }
@media (max-width: 690px) {
  .username { display: none; }
  .app-header { padding: 5px 8px 0; flex-wrap: wrap; gap: 2px; }
  nav { order: 3; width: 100%; }
  nav a { flex: 1; text-align: center; padding: 2px 6px; }
  .nav-meta { gap: 0; }
  .dropdown:first-child .popup { right: auto; left: -40px; }
}
</style>
