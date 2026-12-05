<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, watchEffect } from 'vue'
import { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { TextSelection } from '@tiptap/pm/state'
import type { TiptapDocument } from '../../../../shared/document'
import { createEditorExtensions } from '../core/extensions'
import { createRichBlockViews, RICH_NODE_NAMES } from '../core/richBlockNodeViews'
import { sanitizeClipboardHtml } from '../core/clipboardSanitizer'
import { readVscodeCodeClipboard } from '../core/vscodeClipboard'
import { detectSlashTrigger, type SlashMenuItem, type SlashTrigger } from '../core/overlayModel'
import { detectWikiLinkTrigger, type WikiLinkTrigger, type WikiTarget } from '../core/wikiLinkMenuModel'
import { insertRichContent, isRichSlashAction, richSlashContent } from '../core/slashInsert'
import { runEditorCommand } from '../core/editorCommands'
import { useUiStore } from '../../stores/ui'
import { useI18n } from '../../i18n/useI18n'
import BubbleMenu from './BubbleMenu.vue'
import ImageControls from './ImageControls.vue'
import SlashMenu from './SlashMenu.vue'
import WikiLinkMenu from './WikiLinkMenu.vue'
import BlockPickerDialog from '../../components/BlockPickerDialog.vue'
import PromptDialog from '../../components/PromptDialog.vue'
import TableGrowHandles from './TableGrowHandles.vue'
import '../styles/document.css'

const props = defineProps<{
  content: TiptapDocument
  documentId: string
}>()

const emit = defineEmits<{
  change: [content: TiptapDocument]
  ready: [instanceId: string]
  selectionChange: [hasSelection: boolean]
  focusChange: [focused: boolean]
  requestImage: []
  requestAttachment: []
  insertTable: []
  /** Files dropped or pasted into the body; the pane persists and inserts them. */
  requestFiles: [files: File[]]
  settingsChange: [settings: { foldHeadings: boolean; lineNumbers: boolean }]
  /** A `[[link]]` or backlink was clicked; the page decides where to go. */
  openRecord: [kind: 'document' | 'journal', id: string]
  /** An inline block reference was clicked. */
  openBlock: [docId: string, blockId: string]
}>()

const host = ref<HTMLDivElement | null>(null)
const editor = shallowRef<Editor | null>(null)
const composing = ref(false)
const slashTrigger = ref<SlashTrigger | null>(null)
const wikiTrigger = ref<WikiLinkTrigger | null>(null)
const blockPickerOpen = ref(false)
const blockPickerMode = ref<'link' | 'embed'>('link')
const footnoteEdit = ref<{ id: string | null; text: string } | null>(null)
const ui = useUiStore()
const { t, locale } = useI18n()
let lastPublishedDocument: ProseMirrorNode | null = null
let pendingCompositionUpdate = false

onMounted(async () => {
  if (!host.value) return
  const instance = new Editor({
    element: host.value,
    extensions: [
      // Visual node views for math / diagram / toggle blocks. The plain schema
      // versions are dropped first: registering both would leave two extensions
      // with the same node name, which Tiptap warns about and resolves by luck.
      ...createEditorExtensions({
        foldHeadings: ui.foldHeadings,
        initialFolds: readFolds(props.documentId),
        onFoldsChanged: (folds) => writeFolds(props.documentId, folds),
        lineNumbers: ui.showLineNumbers,
        onOpenWikiLink: (target) => emit('openRecord', target.kind, target.id),
        onOpenBlock: (target) => emit('openBlock', target.docId, target.blockId),
        onEditFootnote: (footnote) => {
          footnoteEdit.value = { id: footnote.id, text: footnote.text }
        },
      }).filter((extension) => !RICH_NODE_NAMES.has(extension.name)),
      ...createRichBlockViews(),
    ],
    content: props.content,
    autofocus: false,
    editorProps: {
      transformPastedHTML: (html) => sanitizeClipboardHtml(html),
      handleDrop: (view, event) => handleFileDrop(event, view),
      handlePaste: (view, event) => handleVscodeCodePaste(view, event) || handleFilePaste(event),
      attributes: {
        class: composeEditorClasses(),
        role: 'textbox',
        'aria-label': t('editor.bodyAria'),
        'aria-multiline': 'true',
        spellcheck: 'true',
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      if (composing.value) {
        pendingCompositionUpdate = true
        return
      }
      publishContent(currentEditor)
      syncSlashTrigger(currentEditor)
      syncWikiTrigger(currentEditor)
    },
    onSelectionUpdate: ({ editor: currentEditor }) => {
      const { from, to } = currentEditor.state.selection
      emit('selectionChange', from !== to)
      syncSlashTrigger(currentEditor)
      syncWikiTrigger(currentEditor)
    },
    onFocus: () => emit('focusChange', true),
    onBlur: () => emit('focusChange', false),
  })
  lastPublishedDocument = instance.state.doc
  editor.value = instance
  instance.view.dom.addEventListener('compositionstart', handleCompositionStart, true)
  instance.view.dom.addEventListener('compositionend', handleCompositionEnd, true)
  emit('ready', instance.instanceId)
})

onBeforeUnmount(() => {
  const instance = editor.value
  if (!instance) return
  instance.view.dom.removeEventListener('compositionstart', handleCompositionStart, true)
  instance.view.dom.removeEventListener('compositionend', handleCompositionEnd, true)
  instance.destroy()
  editor.value = null
})

function handleCompositionStart(): void {
  composing.value = true
  slashTrigger.value = null
  wikiTrigger.value = null
}

function handleCompositionEnd(): void {
  composing.value = false
  if (!pendingCompositionUpdate || !editor.value) return
  pendingCompositionUpdate = false
  void nextTick(() => {
    if (editor.value) {
      publishContent(editor.value)
      syncSlashTrigger(editor.value)
      syncWikiTrigger(editor.value)
    }
  })
}

function syncSlashTrigger(currentEditor: Editor): void {
  if (composing.value || !currentEditor.state.selection.empty) {
    slashTrigger.value = null
    return
  }
  const { from, $from } = currentEditor.state.selection
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\n', '\0')
  slashTrigger.value = detectSlashTrigger(textBefore, from, { composing: composing.value })
}

function syncWikiTrigger(currentEditor: Editor): void {
  if (composing.value || !currentEditor.state.selection.empty) {
    wikiTrigger.value = null
    return
  }
  const { from, $from } = currentEditor.state.selection
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\n', '\0')
  wikiTrigger.value = detectWikiLinkTrigger(textBefore, from, { composing: composing.value })
}

function closeSlashMenu(): void {
  slashTrigger.value = null
}

function closeWikiMenu(): void {
  wikiTrigger.value = null
}

function selectWikiTarget(target: WikiTarget): void {
  const currentEditor = editor.value
  const trigger = wikiTrigger.value
  if (!currentEditor || !trigger) return
  currentEditor
    .chain()
    .focus()
    .deleteRange({ from: trigger.start, to: currentEditor.state.selection.from })
    .insertWikiLink({ targetId: target.id, label: target.title, kind: target.kind })
    .insertContent(' ')
    .run()
  wikiTrigger.value = null
  publishContent(currentEditor)
}

function selectBlock(payload: {
  kind: 'document' | 'journal'
  docId: string
  blockId: string
  title: string
  text: string
}): void {
  const currentEditor = editor.value
  if (!currentEditor) return
  const label = `${payload.title} › ${payload.text}`
  if (blockPickerMode.value === 'embed') {
    insertRichContent(currentEditor, {
      type: 'blockEmbed',
      attrs: {
        docId: payload.docId,
        blockId: payload.blockId,
        label: payload.title,
        snapshot: payload.text,
      },
    })
  } else {
    currentEditor
      .chain()
      .focus()
      .insertBlockReference({ docId: payload.docId, blockId: payload.blockId, label })
      .insertContent(' ')
      .run()
  }
  blockPickerOpen.value = false
  publishContent(currentEditor)
}

function submitFootnote(text: string): void {
  const currentEditor = editor.value
  const editing = footnoteEdit.value
  if (!currentEditor || !editing) return
  if (editing.id) currentEditor.chain().focus().updateFootnote(editing.id, text).run()
  else currentEditor.chain().focus().insertFootnote({ text }).run()
  footnoteEdit.value = null
  publishContent(currentEditor)
}

function selectSlashItem(item: SlashMenuItem): void {
  const currentEditor = editor.value
  const trigger = slashTrigger.value
  if (!currentEditor || !trigger) return
  const to = currentEditor.state.selection.from
  currentEditor.chain().focus().deleteRange({ from: trigger.start, to }).run()
  slashTrigger.value = null

  if (item.command) {
    runEditorCommand(currentEditor, item.command)
  } else if (item.action === 'image') {
    emit('requestImage')
  } else if (item.action === 'attachment') {
    emit('requestAttachment')
  } else if (item.action === 'table') {
    emit('insertTable')
  } else if (item.action === 'wikiLink') {
    // Reuse the typed `[[` flow so the picker behaves identically whichever
    // entry point the user took.
    const at = currentEditor.state.selection.from
    currentEditor.chain().focus().insertContent('[[').run()
    wikiTrigger.value = { start: at, query: '' }
  } else if (item.action === 'blockRef' || item.action === 'blockEmbed') {
    blockPickerMode.value = item.action === 'blockEmbed' ? 'embed' : 'link'
    blockPickerOpen.value = true
  } else if (item.action === 'footnote') {
    footnoteEdit.value = { id: null, text: '' }
  } else if (isRichSlashAction(item.action)) {
    insertRichContent(currentEditor, richSlashContent(item.action))
  }
  publishContent(currentEditor)
}

function publishContent(currentEditor: Editor): void {
  const document = currentEditor.state.doc
  // ProseMirror documents are immutable: reference identity changes only when
  // the document content changes. This avoids serializing the whole document
  // just to suppress duplicate publishes from command handlers.
  if (document === lastPublishedDocument) return
  lastPublishedDocument = document
  emit('change', currentEditor.getJSON() as TiptapDocument)
}

/**
 * Handles files dropped onto the editor.
 *
 * ProseMirror would otherwise insert an `img` pointing at `file://…`, which
 * the app cannot load and which disappears on the next reload. Files are
 * handed to the pane, which stores them as attachments first.
 *
 * @returns true when the event was consumed, so ProseMirror stops there.
 */
function handleFileDrop(event: DragEvent, view: EditorView): boolean {
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (!files.length) return false
  event.preventDefault()
  // Put the caret where the drop happened so the insert lands in place.
  const position = view.posAtCoords({ left: event.clientX, top: event.clientY })
  if (position && editor.value) editor.value.chain().focus().setTextSelection(position.pos).run()
  emit('requestFiles', files)
  return true
}

/** Handle VS Code's private clipboard format before its built-in plugin parses it. */
function handleVscodeCodePaste(view: EditorView, event: ClipboardEvent): boolean {
  const payload = readVscodeCodeClipboard(event.clipboardData)
  if (!payload) return false

  const codeBlock = view.state.schema.nodes.codeBlock
  if (!codeBlock) return false

  const textNode = view.state.schema.text(payload.text)
  const transaction = view.state.tr.replaceSelectionWith(
    codeBlock.create({ language: payload.language }, textNode),
  )
  if (transaction.selection.$from.parent.type !== codeBlock) {
    transaction.setSelection(TextSelection.near(
      transaction.doc.resolve(Math.max(0, transaction.selection.from - 2)),
    ))
  }
  transaction.setMeta('paste', true)
  event.preventDefault()
  view.dispatch(transaction)
  return true
}

/** Images copied from another app arrive as clipboard files, not text. */
function handleFilePaste(event: ClipboardEvent): boolean {
  const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'))
  if (!files.length) return false
  event.preventDefault()
  emit('requestFiles', files)
  return true
}

function focus(): void {
  editor.value?.commands.focus()
}

/**
 * Folding and typography are presentation only, so each switch maps to a class
 * on the editor element instead of rebuilding the editor (which would lose the
 * caret and the undo history).
 */
function composeEditorClasses(): string {
  return [
    'shizhi-editor',
    'shizhi-editor--document',
    ui.indentGuides ? 'has-indent-guides' : '',
    ui.hangingIndent ? 'has-hanging-indent' : '',
    ui.showLineNumbers ? 'has-line-numbers' : '',
    `lang-${locale.value}`,
  ].filter(Boolean).join(' ')
}

watchEffect(() => {
  const dom = editor.value?.view.dom
  if (!dom) return
  dom.className = composeEditorClasses()
})

// The editor itself is created with these settings on mount; toggling them at
// runtime needs a fresh instance because ProseMirror plugins are fixed at
// construction time.
watch(
  () => [ui.foldHeadings, ui.showLineNumbers] as const,
  () => emit('settingsChange', { foldHeadings: ui.foldHeadings, lineNumbers: ui.showLineNumbers }),
)

function readFolds(documentId: string): string[] {
  try {
    const raw = localStorage.getItem(foldsKey(documentId))
    const parsed = raw ? JSON.parse(raw) : null
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : []
  } catch {
    return []
  }
}

function writeFolds(documentId: string, folds: string[]): void {
  try {
    if (folds.length) localStorage.setItem(foldsKey(documentId), JSON.stringify(folds))
    else localStorage.removeItem(foldsKey(documentId))
  } catch {
    // Collapsing is a convenience; failing to remember it must not break editing.
  }
}

function foldsKey(documentId: string): string {
  return `shizhi.folds.${documentId}`
}

defineExpose({
  focus,
  getEditor: () => editor.value,
  isComposing: () => composing.value,
})
</script>

<template>
  <div ref="host" class="document-editor-host" />
  <SlashMenu
    v-if="editor && slashTrigger"
    :editor="editor"
    :trigger="slashTrigger"
    :suppressed="composing"
    @select="selectSlashItem"
    @close="closeSlashMenu"
  />
  <WikiLinkMenu
    v-if="editor && wikiTrigger"
    :editor="editor"
    :trigger="wikiTrigger"
    :suppressed="composing"
    @select="selectWikiTarget"
    @close="closeWikiMenu"
  />
  <BlockPickerDialog
    :open="blockPickerOpen"
    :mode="blockPickerMode"
    @select="selectBlock"
    @close="blockPickerOpen = false"
  />
  <PromptDialog
    :open="footnoteEdit !== null"
    :title="t('footnote.editTitle')"
    :label="t('footnote.label')"
    :initial-value="footnoteEdit?.text ?? ''"
    maxlength="300"
    @submit="submitFootnote"
    @close="footnoteEdit = null"
  />
  <BubbleMenu v-if="editor" :editor="editor" :composing="composing" />
  <ImageControls v-if="editor" :editor="editor" />
  <TableGrowHandles v-if="editor" :editor="editor" />
</template>

<style scoped>
.document-editor-host {
  width: 100%;
  min-height: 100%;
}
</style>
