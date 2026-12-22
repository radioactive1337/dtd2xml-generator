<template>
  <div v-if="workspaceReady && activeId" class="workspace">
    <p v-if="draftWarning" class="workspace-warning" role="alert">{{ draftWarning }}</p>
    <PaneSwitch v-if="narrow" v-model="showXml" />
    <div class="generator" ref="generatorRef">
      <div v-show="leftVisible" id="generator-sidebar" class="generator-left" :style="{ width: leftWidth + 'px' }">
        <GeneratorDtdSection
          :can-update-dtd="isAdmin"
          :schema-id="schemaId"
          :collapsed="dtdCollapsed"
          :file-name="dtdMeta.fileName"
          :element-count="dtdMeta.elementCount"
          :element-count-label="elementCountLabel"
          :import-source="dtdMeta.importSource"
          :updated-at="dtdMeta.updatedAt"
          :source-type="dtdMeta.sourceType"
          @toggle-collapse="dtdCollapsed = !dtdCollapsed"
          @uploaded="onDtdUploaded"
        />

        <GeneratorLeftTabs
          :tabs="leftTabs"
          :active-tab="activeTab"
          :show-data-badge="showDataBadge"
          :data-tab-badge-label="dataTabBadgeLabel"
          :results-tab-badge="validationFailure ? 'error' : resultsTabBadge"
          :error-count="errorCount"
          :results-tab-badge-label="validationFailure || (errorCount ? formatErrors(errorCount) : resultsTabBadgeLabel)"
          @update:active-tab="activeTab = $event"
          @tab-keydown="onTabKeydown"
        />

        <div class="card controls left-panel-body">
          <div
            class="left-tab-content"
            role="tabpanel"
            :aria-labelledby="`left-tab-${activeTab}`"
          >
            <p v-if="!schemaId && leftTabs.some(t => t.id === activeTab)" class="error-msg">
              Схема DTD недоступна. {{ isAdmin ? 'Загрузите схему выше.' : 'Обратитесь к администратору.' }}
            </p>
            <GeneratorStructureTab
              :key="`${activeId}:${structureKey}`"
              v-if="schemaId"
              v-show="activeTab === 'structure'"
              :tree="tree"
              :schema-id="schemaId"
              :elements="elements"
              :element-docs="elementDocs"
              v-model:root-element="rootElement"
              v-model:mode="mode"
              v-model:repeat-count="repeatCount"
              v-model:repeat-overrides="repeatOverrides"
              :repeatable-paths="repeatablePaths"
            />

            <GeneratorDataTab
              v-show="activeTab === 'data'"
              :fill-strategy="fillStrategy"
              :strategy-chosen="strategyChosen"
              @update:fill-strategy="selectStrategy"
              v-model:llm-alias="llmAlias"
              :llm-aliases="llmAliases"
              :default-llm-alias="defaultLlmAlias"
              v-model:auto-validate-after-fill="autoValidateAfterFill"
              v-model:preserve-filled="preserveFilled"
              v-model:mapping-preset-name="mappingPresetName"
              v-model:selected-mapping-preset-names="selectedMappingPresetNames"
              :is-hybrid-strategy="isHybridStrategy"
              :mapping-presets="mappingPresets"
              :preset-dropdown-label="presetDropdownLabel"
              :sql-mappings="sqlMappings"
              :mapping-preview="mappingPreview"
              :mapping-validation="mappingValidation"
              :fill-provenance="fillProvenance"
              :fill-warnings="fillWarnings"
              @go-to-fill-warning="reveal(goToFillWarning, $event)"
              @save-mapping-preset="saveMappingPreset"
              @open-mapping-wizard="openMappingWizard"
              @remove-mapping="removeMapping"
              @delete-mapping-preset="deleteMappingPreset"
              @remove-selected-preset="removeSelectedPreset"
            />

            <GeneratorResultsTab
              v-show="activeTab === 'results'"
              :validation-result="validationResult"
              :build-info="buildInfo"
              :xml-sync-hint="xmlSyncHint"
              :validation-status="validationStatus"
              :validation-failure="validationFailure"
              @go-to-error="reveal(goToValidationError, $event)"
            />

            <GeneratorHistoryTab
              v-show="activeTab === 'history'"
              :history="generationHistory"
              :max-entries="historyMaxEntries"
              @restore="restoreFromHistory"
              @remove="removeHistoryEntry"
              @clear-history="clearGenerationHistory"
            />

            <GeneratorCompareTab
              v-show="activeTab === 'compare'"
              :report="compareReport"
              :compare-error="compareError"
              :compare-block="compareBlock"
              :has-unique-paths="hasUniquePaths"
              :ai-available="llmAliases.length > 0"
              :ai-explanation="aiExplanation"
              :ai-loading="aiLoading"
              :ai-error="aiError"
              @run-explain="runExplain"
              @go-to-path="reveal(goToComparePath, $event)"
            />

            <GeneratorLibraryTab
              v-show="activeTab === 'library'"
              v-model:library-active-scope="libraryActiveScope"
              :shared-categories="sharedCategories"
              :personal-documents="personalDocuments"
              :personal-folders="personalFolders"
              :sync-status="syncStatus"
              :library-syncing="librarySyncing"
              :library-loading="libraryLoading"
              :opening-documents="openingDocuments"
              :library-error="libraryError"
              :category-documents="categoryDocuments"
              :loading-category="loadingCategory"
              :elements="elements"
              :element-docs="elementDocs"
              :root-element="rootElement"
              :schema-id="schemaId"
              @library-sync="handleLibrarySync"
              @library-expand-category="handleLibraryExpandCategory"
              @library-open-shared="handleLibraryOpenShared"
              @library-open-personal="handleLibraryOpenPersonal"
              @library-share-personal="openSharePersonalDialog"
              @library-delete-personal="handleLibraryDeletePersonal"
              @library-create-folder="handleCreatePersonalFolder"
              @library-rename-folder="handleRenamePersonalFolder"
              @library-delete-folder="handleDeletePersonalFolder"
              @library-move-personal="handleMovePersonalDocument"
            />
          </div>

          <GeneratorActionFooter
            :active-tab="activeTab"
            :comparing="comparing"
            :compare-block="compareBlock"
            :build-info="buildInfo"
            :filled="source === 'filled'"
            :fill-warnings="fillWarnings"
            :can-generate="canGenerate"
            :has-schema="!!schemaId"
            @compare="runCompare"
            @navigate="activeTab = $event"
            :generating="generating"
            :xml-text="xmlText"
            :filling="filling"
            :has-mapping-blockers="hasMappingBlockers || hasLlmBlocker"
            :can-validate="canValidate"
            :validating="validating"
            :fill-status-message="fillStatusMessage"
            :fill-percent="fillPercent"
            :fill-elapsed-label="fillElapsedLabel"
            :error="error"
            @generate="generate"
            @fill="fill"
            @cancel-fill="cancelFill"
            @validate="validate"
          />
        </div>

        <GeneratorLeftTabs
          tools
          :tabs="tools"
          :active-tab="activeTab"
          @update:active-tab="activeTab = $event"
          @tab-keydown="onTabKeydown"
        />

        <MappingWizard
          :open="wizardOpen"
          :initial-mapping="wizardInitialMapping"
          :schema-id="schemaId"
          :xml-text="xmlText"
          :elements="elements"
          :element-docs="elementDocs"
          :element-attribute-docs="elementAttributeDocs"
          :element-attributes="elementAttributes"
          :db-aliases="dbAliases"
          :llm-alias="llmAlias"
          :available-paths="availableElementPaths"
          @close="onWizardClose"
          @finish="onWizardFinish"
        />
      </div>

      <div v-show="leftVisible && !narrow" class="col-divider" @mousedown.prevent="startHResize" title="Потяните для изменения ширины" />

      <div v-show="rightVisible" class="generator-right">
        <DocumentTabs
          :tabs="documentTabs"
          :active-id="activeId"
          :show-panel-toggle="!narrow"
          :panel-visible="leftVisible"
          @select="select"
          @command="documentCommand"
          @move="move"
          @rename="renameDocument"
          @toggle-panel="togglePanel"
        />
        <XmlEditor
          ref="xmlEditorRef"
          :documents="documents"
          :active-id="activeId"
          :read-only="filling"
          :begin-import="beginImport"
          :model-value="xmlText"
          :filename="filename"
          :dirty="xmlDirty"
          @cursor="cursor = $event"
          :validation-errors="validationResult?.valid === false ? validationResult.errors : []"
          :can-save="canSaveLibraryDocument && !saving"
          :unique-ranges="uniqueRanges"
          :git-push-enabled="gitPushEnabled"
          :root-element="rootElement"
          :git-push-submitting="gitPushSubmitting"
          :git-push-message="gitPushMessage"
          :git-push-error="gitPushError"
          :git-push-warnings="gitPushWarnings"
          :git-push-warning-count="gitPushWarningCount"
          @content-change="onEditorContentChange"
          @view-state="onEditorViewState"
          @clear="onEditorClear"
          @import="onXmlFileImported"
          @document-paste="onDocumentPaste"
          @save="handleLibrarySave"
          @share="openShareInlineDialog"
          @push-to-git="handleGitPush"
          @push-dialog-open="resetGitPushFeedback"
          @push-dialog-close="resetGitPushFeedback"
        />
      </div>

      <ShareDocumentDialog
        :open="shareDialogOpen"
        :document-label="shareDialogMode === 'personal' ? shareDialogDocumentName : ''"
        :require-document-name="shareDialogMode === 'inline'"
        :default-document-name="rootElement || 'document'"
        :submitting="shareDialogSubmitting"
        :error-message="shareDialogError"
        @close="closeShareDialog"
        @submit="handleShareSubmit"
      />
    </div>
    <footer class="status-bar">
      <button :disabled="!schemaId" :title="validationFailure || 'Открыть проверку'" @click="showResults">
        <span aria-live="polite" :class="{ invalid: validationFailure || validationResult?.valid === false, valid: validationResult?.valid }">
          {{ schemaId ? 'DTD · ' + validationStatus : 'DTD не загружена' }}
        </span>
      </button>
      <span class="spacer" />
      <span v-if="buildInfo?.node_count">{{ formatNodes(buildInfo.node_count) }}</span>
      <span v-if="xmlText">{{ lineCount }}</span>
      <span v-if="rightVisible">Стр. {{ cursor.lineNumber }}, ст. {{ cursor.column }}</span>
      <DocTooltip v-if="draftSaved" tabindex="0"
                  text="Черновик хранится только в этом браузере. Чтобы записать XML в «Мои документы», нажмите «Сохранить».">
        Черновик сохранён
      </DocTooltip>
      <span>{{ encoding }}</span>
    </footer>
  </div>
  <p v-else-if="!workspaceReady" role="status">Восстановление рабочего пространства…</p>
</template>

<script setup>
defineOptions({ name: 'GeneratorView' })

import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { formatNodes, formatCount, formatErrors } from '../utils/ruPlural'
import { exportEncoding } from '../utils/xmlDownload'
import PaneSwitch from '../components/PaneSwitch.vue'
import XmlEditor from '../components/XmlEditor.vue'
import DocumentTabs from '../components/generator/DocumentTabs.vue'
import MappingWizard from '../components/MappingWizard.vue'
import GeneratorDtdSection from '../components/generator/GeneratorDtdSection.vue'
import GeneratorLeftTabs from '../components/generator/GeneratorLeftTabs.vue'
import GeneratorStructureTab from '../components/generator/GeneratorStructureTab.vue'
import GeneratorDataTab from '../components/generator/GeneratorDataTab.vue'
import GeneratorHistoryTab from '../components/generator/GeneratorHistoryTab.vue'
import { tools } from '../composables/generator/useGeneratorTabs'
import GeneratorResultsTab from '../components/generator/GeneratorResultsTab.vue'
import DocTooltip from '../components/DocTooltip.vue'
import GeneratorCompareTab from '../components/generator/GeneratorCompareTab.vue'
import GeneratorLibraryTab from '../components/generator/GeneratorLibraryTab.vue'
import GeneratorActionFooter from '../components/generator/GeneratorActionFooter.vue'
import ShareDocumentDialog from '../components/generator/ShareDocumentDialog.vue'
import { useGenerator } from '../composables/generator/useGenerator'
import { useAuth } from '../composables/useAuth'

const { isAdmin } = useAuth()
const props = defineProps({ active: { type: Boolean, default: true } })

const {
  generatorRef,
  workspaceReady, draftWarning, draftSaved, onEditorViewState,
  activeId, documents, documentTabs, select, move, documentCommand, renameDocument,
  tree,
  xmlEditorRef,
  xmlDirty, documentName, validationStatus, validationFailure, saving,
  leftWidth, narrow, showXml, leftVisible, rightVisible, togglePanel,
  dtdCollapsed,
  startHResize,
  stopResize,
  leftTabs,
  schemaId,
  dtdMeta,
  elementCountLabel,
  elements,
  elementDocs,
  elementAttributeDocs,
  elementAttributes,
  rootElement,
  mode,
  repeatCount,
  repeatOverrides,
  repeatablePaths,
  fillStrategy,
  strategyChosen,
  selectStrategy,
  isHybridStrategy,
  dbAliases,
  llmAliases,
  defaultLlmAlias,
  llmAlias,
  mappingPresetName,
  selectedMappingPresetNames,
  mappingPresets,
  wizardOpen,
  wizardInitialMapping,
  mappingPreview,
  sqlMappings,
  presetDropdownLabel,
  mappingValidation,
  hasMappingBlockers,
  hasLlmBlocker,
  availableElementPaths,
  xmlText,
  buildInfo,
  generating,
  filling,
  fillStatusMessage,
  fillPercent,
  fillElapsedLabel,
  fillProvenance,
  fillWarnings,
  validating,
  validationResult,
  generationHistory,
  historyMaxEntries,
  activeTab,
  autoValidateAfterFill,
  preserveFilled,
  showDataBadge,
  dataTabBadgeLabel,
  resultsTabBadge,
  resultsTabBadgeLabel,
  onTabKeydown,
  error,
  xmlSyncHint,
  canGenerate,
  canValidate,
  onDtdUploaded,
  openMappingWizard,
  onWizardClose,
  removeMapping,
  saveMappingPreset,
  removeSelectedPreset,
  deleteMappingPreset,
  onWizardFinish,
  goToValidationError,
  goToFillWarning,
  onEditorContentChange,
  onEditorClear,
  onXmlFileImported,
  beginImport,
  onDocumentPaste,
  restoreFromHistory,
  removeHistoryEntry,
  clearGenerationHistory,
  libraryActiveScope,
  sharedCategories,
  personalDocuments,
  personalFolders,
  syncStatus,
  librarySyncing,
  libraryLoading,
  openingDocuments,
  libraryError,
  canSaveLibraryDocument,
  gitPushEnabled,
  gitPushSubmitting,
  gitPushMessage,
  gitPushError,
  gitPushWarnings,
  gitPushWarningCount,
  resetGitPushFeedback,
  handleGitPush,
  categoryDocuments,
  loadingCategory,
  handleLibrarySync,
  handleLibraryExpandCategory,
  handleLibraryOpenShared,
  handleLibraryOpenPersonal,
  handleLibrarySave,
  handleLibraryDeletePersonal,
  handleCreatePersonalFolder,
  handleRenamePersonalFolder,
  handleDeletePersonalFolder,
  handleMovePersonalDocument,
  shareDialogOpen,
  shareDialogMode,
  shareDialogDocumentName,
  shareDialogSubmitting,
  shareDialogError,
  openSharePersonalDialog,
  openShareInlineDialog,
  closeShareDialog,
  handleShareSubmit,
  generate,
  fill,
  cancelFill,
  validate,
  compareReport,
  comparing,
  compareBlock,
  compareError,
  uniqueRanges,
  hasUniquePaths,
  aiExplanation,
  aiLoading,
  aiError,
  runCompare,
  runExplain,
  goToComparePath,
  source, structureKey,
} = useGenerator(() => props.active)

const errorCount = computed(() => validationResult.value?.errors?.length || 0)
async function reveal(goTo, target) {
  showXml.value = true
  await nextTick()
  goTo(target)
}

const cursor = ref({ lineNumber: 1, column: 1 })
const filename = computed(() => {
  const name = documentName.value || (xmlText.value && rootElement.value) || 'Без имени'
  return /\.xml$/i.test(name) ? name : name + '.xml'
})
const encoding = computed(() => exportEncoding(xmlText.value))
const lineCount = computed(() => formatCount(xmlText.value.split(/\r\n?|\n/).length, 'строка', 'строки', 'строк'))

function showResults() {
  if (!leftVisible.value) togglePanel()
  activeTab.value = 'results'
}

function shortcut(event) {
  if (!event.ctrlKey || event.altKey || event.isComposing || event.defaultPrevented) return
  const save = event.code === 'KeyS'
  if (!save && (event.code !== 'KeyB' || event.shiftKey)) return
  if (document.querySelector('dialog[open], [aria-modal=true], .share-dialog-backdrop, .save-dialog-backdrop, .modal-overlay, .monaco-editor .find-widget.visible')) return
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat) return
  if (save) xmlEditorRef.value?.save(event.shiftKey)
  else togglePanel()
}

function removeShortcut() {
  window.removeEventListener('keydown', shortcut, true)
}
watch(() => props.active, (active) => {
  if (active) window.addEventListener('keydown', shortcut, true)
  else {
    removeShortcut()
    stopResize()
  }
}, { immediate: true })
onBeforeUnmount(removeShortcut)
</script>

<style scoped>
.workspace-warning {
  margin: 0;
  padding: 5px 10px;
  color: var(--warning);
  border-bottom: 1px solid var(--border);
  font-size: 13px;
}
.status-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px 14px;
  padding: 3px 10px;
  flex: none;
  background: var(--surface);
  color: var(--text-muted);
  font-size: 12px;
  border-top: 1px solid var(--border);
  font-variant-numeric: tabular-nums;
}
.status-bar .spacer { flex: 1; }
.status-bar button { background: transparent; padding: 1px 2px; color: inherit; font: inherit; }
.status-bar button:enabled:hover { background: var(--surface-hover); }
.status-bar .valid { color: var(--success); }
.status-bar .invalid { color: var(--danger); }
.generator {
  display: flex;
  align-items: stretch;
  gap: 0;
  height: 100%;
  flex: 1;
  min-height: 0;
}

.generator-left {
  display: flex;
  flex-direction: column;
  gap: 0;
  flex-shrink: 0;
  min-width: 0;
  background: var(--surface);
  height: 100%;
  overflow: hidden;
}

.left-panel-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  margin-top: 0;
  container-type: inline-size;
  border: none;
  border-radius: 0;
  padding: 0;
}

.left-tab-content {
  flex: 1;
  min-height: 0;
  min-width: 0;
  padding: 10px;
  overflow-x: auto;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.col-divider {
  width: 5px;
  align-self: stretch;
  cursor: col-resize;
  position: relative;
  flex-shrink: 0;
}

.col-divider::after {
  content: '';
  position: absolute;
  left: 50%;
  top: 0;
  bottom: 0;
  width: 1px;
  transform: translateX(-50%);
  background: var(--border);
  border-radius: 2px;
  transition: background 0.15s;
}

.col-divider:hover::after {
  background: var(--accent);
}

.generator-right {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
}

.controls {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin-top: 0;
}

@media (width < 900px) {
  .generator {
    flex-direction: column;
  }
  .generator-left {
    width: 100% !important;
  }
  .col-divider {
    display: none;
  }
}
</style>
