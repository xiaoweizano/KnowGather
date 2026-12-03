<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { Editor } from '@tiptap/core'
import type { TiptapDocument } from '../../../shared/document'
import EditorToolbar from '../editor/components/EditorToolbar.vue'
import EditorCanvas from '../editor/components/EditorCanvas.vue'
import OutlinePanel from '../editor/components/OutlinePanel.vue'
import FindBar from '../editor/components/FindBar.vue'
import EditorStatusBar from './EditorStatusBar.vue'
import BacklinksPanel from './BacklinksPanel.vue'
import { getShizhiApi } from '../services/api'
import { useUiStore } from '../stores/ui'
import { useI18n } from '../i18n/useI18n'
import type { AttachmentReference, RecordKind } from '../../../shared/document'

const props = withDefaults(defineProps<{
  content: TiptapDocument
  documentId: string
  recordKind?: RecordKind
  showStatusBar?: boolean
  showToolbar?: boolean
}>(), {
  recordKind: 'document',
  showStatusBar: true,
  showToolbar: true,
})

const emit = defineEmits<{
  change: [content: TiptapDocument]
  ready: [editor: Editor | null]
  selectionChange: [hasSelection: boolean]
  notify: [message: string]
  settingsChange: [settings: { foldHeadings: boolean; lineNumbers: boolean }]
  openRecord: [kind: RecordKind, id: string]
  openBlock: [docId: string, blockId: string]
}>()

const ui = useUiStore()
const { t } = useI18n()
const api = getShizhiApi()
const canvas = ref<{ getEditor: () => Editor | null } | null>(null)
// The editor instance must stay raw: Vue's reactive proxy breaks ProseMirror
// transactions ("Applying a mismatched transaction"), which silently killed
// every toolbar command that ran through the proxied instance.
const editor = shallowRef<Editor | null>(null)
const outline = ref<{ refresh: () => void } | null>(null)
const findOpen = ref(false)

const outlineVisible = computed(() => ui.outlineVisible && Boolean(editor.value))

function handleReady(instance: Editor | null): void {
  editor.value = instance
  emit('ready', instance)
}

function handleSettingsChange(settings: { foldHeadings: boolean; lineNumbers: boolean }): void {
  emit('settingsChange', settings)
}

function getEditor(): Editor | null {
  return editor.value
}

function focus(): void {
  editor.value?.commands.focus()
}

function refreshOutline(): void {
  outline.value?.refresh()
}

/* ---------------------------------------------------------- insert actions */
/*
 * The pane owns image / attachment / table insertion itself. It used to
 * forward them to each caller, and the journal page never listened, so those
 * toolbar buttons and slash items silently did nothing there.
 */

function notify(message: string): void {
  emit('notify', message)
}

async function pickImages(): Promise<void> {
  try {
    insertImages(await api.attachments.pickImages())
  } catch {
    notify(t('document.toast.imageFailed'))
  }
}

function insertImages(references: readonly AttachmentReference[]): void {
  const instance = editor.value
  if (!instance || references.length === 0) return
  for (const reference of references) {
    instance.chain().focus().insertContent({
      type: 'image',
      attrs: {
        src: reference.url,
        alt: reference.name,
        title: reference.name,
        width: '100',
        align: 'center',
      },
    }).run()
  }
  notify(references.length === 1 ? t('document.toast.imageInserted') : t('document.toast.imagesInserted', { count: references.length }))
}

async function pickAttachments(): Promise<void> {
  try {
    insertAttachments(await api.attachments.pickFiles())
  } catch {
    notify(t('document.toast.attachmentFailed'))
  }
}

function insertAttachments(references: readonly AttachmentReference[]): void {
  const instance = editor.value
  if (!instance || references.length === 0) return
  for (const reference of references) {
    instance.chain().focus().insertContent({
      type: 'attachment',
      attrs: { ...reference },
    }).run()
  }
  notify(references.length === 1 ? t('document.toast.attachmentInserted') : t('document.toast.attachmentsInserted', { count: references.length }))
}

function insertTable(rows = 3, cols = 3): void {
  const instance = editor.value
  if (!instance) return
  instance.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run()
  notify(t('document.toast.tableInserted'))
}

/**
 * Saves dropped or pasted files as attachments, then inserts them.
 *
 * Images become image nodes (they render inline); anything else becomes an
 * attachment card. The bytes go through the same `saveImage` bridge the
 * importer uses, so a screenshot pasted from the clipboard ends up on disk
 * exactly like a picked file would.
 */
async function insertFiles(files: readonly File[]): Promise<void> {
  if (!files.length) return
  const images: AttachmentReference[] = []
  const attachments: AttachmentReference[] = []
  for (const file of files) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const extension = (file.name.split('.').pop() ?? '').toLowerCase()
      const isImage = file.type.startsWith('image/')
      if (isImage) {
        images.push(await api.attachments.saveImage({ bytes, name: file.name || 'image.png', mimeType: file.type, extension }))
      } else if (typeof api.attachments.addBytes === 'function') {
        attachments.push(await api.attachments.addBytes({ bytes, name: file.name, mimeType: file.type || 'application/octet-stream' }))
      }
    } catch {
      notify(t('document.toast.imageFailed'))
    }
  }
  insertImages(images)
  insertAttachments(attachments)
}

defineExpose({ getEditor, focus, refreshOutline, openFind })

/**
 * Opens the find bar; the keyboard shortcut and the toolbar both land here.
 * Focus goes to the query field so the user can type immediately.
 */
function openFind(): void {
  findOpen.value = true
}

/** Ctrl/Cmd+F inside the editor is ours; the browser's own find is useless here. */
function handleFindShortcut(event: KeyboardEvent): void {
  if (event.isComposing || (!event.ctrlKey && !event.metaKey) || event.shiftKey || event.altKey) return
  if (event.key.toLowerCase() !== 'f') return
  if (!props.showToolbar) return
  event.preventDefault()
  findOpen.value = true
}

onMounted(() => document.addEventListener('keydown', handleFindShortcut))
onBeforeUnmount(() => document.removeEventListener('keydown', handleFindShortcut))
</script>

<template>
  <div class="editor-pane">
    <div v-if="props.showToolbar" class="toolbar-wrap">
      <EditorToolbar
        :editor="editor"
        @notify="emit('notify', $event)"
        @request-image="pickImages"
        @request-attachment="pickAttachments"
        @insert-table="insertTable"
        @fold-all="editor?.commands.foldAllHeadings()"
        @unfold-all="editor?.commands.unfoldAllHeadings()"
      />
      <div class="toolbar-scrim" />
    </div>

    <div class="editor-body">
      <!-- The find bar sits over the canvas, the way a document viewer's does;
           the canvas keeps its scroll position while it is open. -->
      <div class="editor-main">
        <EditorCanvas
          ref="canvas"
          :content="props.content"
          :document-id="props.documentId"
          @ready="handleReady"
          @change="emit('change', $event)"
          @selection-change="emit('selectionChange', $event)"
          @request-image="pickImages"
          @request-attachment="pickAttachments"
          @insert-table="insertTable"
          @request-files="insertFiles"
          @notify="emit('notify', $event)"
          @settings-change="handleSettingsChange"
          @open-record="(kind, id) => emit('openRecord', kind, id)"
          @open-block="(docId, blockId) => emit('openBlock', docId, blockId)"
        />
        <FindBar
          v-if="findOpen"
          :editor="editor"
          @close="findOpen = false"
        />
      </div>
      <OutlinePanel
        v-if="outlineVisible"
        ref="outline"
        :editor="editor"
        @close="ui.setOutlineVisible(false)"
      />
    </div>

    <BacklinksPanel
      :kind="props.recordKind"
      :record-id="props.documentId"
      @open="(kind, id) => emit('openRecord', kind, id)"
    />

    <EditorStatusBar v-if="props.showStatusBar" @find="findOpen = true" />
  </div>
</template>

<style scoped>
.editor-pane {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

.toolbar-wrap {
  position: relative;
  flex: 0 0 auto;
  min-width: 0;
}

.toolbar-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 24px;
  background: linear-gradient(90deg, transparent, var(--panel-strong));
  pointer-events: none;
}

.editor-body {
  position: relative;
  display: flex;
  min-height: 0;
  flex: 1;
}

.editor-main {
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
}
</style>
