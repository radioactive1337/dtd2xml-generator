<template>
  <div class="tab-pane library-tab">
    <XmlLibraryPanel
      :active-scope="libraryActiveScope"
      :shared-categories="sharedCategories"
      :personal-documents="personalDocuments"
      :personal-folders="personalFolders"
      :sync-status="syncStatus"
      :syncing="librarySyncing"
      :loading="libraryLoading"
      :opening-documents="openingDocuments"
      :library-error="libraryError"
      :category-documents="categoryDocuments"
      :loading-category="loadingCategory"
      :current-schema-id="schemaId"
      :current-root-element="rootElement"
      @update:active-scope="$emit('update:library-active-scope', $event)"
      @sync="$emit('library-sync')"
      @expand-category="(cat) => $emit('library-expand-category', cat)"
      @open-shared="(cat, id) => $emit('library-open-shared', cat, id)"
      @open-personal="(name) => $emit('library-open-personal', name)"
      @share-personal="(name) => $emit('library-share-personal', name)"
      @delete-personal="(name) => $emit('library-delete-personal', name)"
      @create-folder="(name) => $emit('library-create-folder', name)"
      @rename-folder="(name, nextName) => $emit('library-rename-folder', name, nextName)"
      @delete-folder="(name) => $emit('library-delete-folder', name)"
      @move-personal="(name, folder) => $emit('library-move-personal', name, folder)"
    />
  </div>
</template>

<script setup>
import XmlLibraryPanel from './XmlLibraryPanel.vue'

defineProps({
  libraryActiveScope: { type: String, default: 'shared' },
  sharedCategories: { type: Array, default: () => [] },
  personalDocuments: { type: Array, default: () => [] },
  personalFolders: { type: Array, default: () => [] },
  syncStatus: { type: Object, default: null },
  librarySyncing: { type: Boolean, default: false },
  libraryLoading: { type: Boolean, default: false },
  openingDocuments: { type: Number, default: 0 },
  libraryError: { type: String, default: '' },
  categoryDocuments: { type: Object, default: () => ({}) },
  loadingCategory: { type: String, default: null },
  schemaId: { type: String, default: '' },
  rootElement: { type: String, default: '' },
})

defineEmits([
  'update:library-active-scope',
  'library-sync',
  'library-expand-category',
  'library-open-shared',
  'library-open-personal',
  'library-share-personal',
  'library-delete-personal',
  'library-create-folder',
  'library-rename-folder',
  'library-delete-folder',
  'library-move-personal',
])
</script>

<style scoped>
.library-tab {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
</style>
