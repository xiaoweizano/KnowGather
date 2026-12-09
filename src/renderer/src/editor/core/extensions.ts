import StarterKit from '@tiptap/starter-kit'
import { Extension, type Editor } from '@tiptap/core'
import Underline from '@tiptap/extension-underline'
import Link from '@tiptap/extension-link'
// Placeholder has to come from the same @tiptap/extensions build as the rest of
// the editor: the standalone `@tiptap/extension-placeholder` copy resolves its
// own `@tiptap/pm`, which bundles a second prosemirror-view. Decorations made
// by that copy cannot be merged with ours — ProseMirror throws while diffing,
// and every command (toolbar included) dies silently.
import { Placeholder } from '@tiptap/extensions/placeholder'
import { UndoRedo } from '@tiptap/extensions/undo-redo'
import { TextStyle } from '@tiptap/extension-text-style'
import { FontSize } from '@tiptap/extension-text-style/font-size'
import Color from '@tiptap/extension-color'
import TextAlign from '@tiptap/extension-text-align'
import { TableKit } from '@tiptap/extension-table'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { CharacterCount } from '@tiptap/extensions/character-count'
import { Highlight } from '../extensions/highlight'
import { ShizhiImage } from '../extensions/image'
import { Attachment } from '../extensions/attachment'
import { BlockNumbers } from '../extensions/blockNumbers'
import { FoldHeadings } from '../extensions/foldHeadings'
import { FoldCommands } from '../extensions/foldCommands'
import { Subscript, Superscript } from '../extensions/script'
import { MarkdownShortcuts } from '../extensions/markdownShortcuts'
import { BlockFormat } from '../extensions/blockFormat'
import { CalloutBlock, Column, ColumnsBlock, DiagramBlock, MathBlock, ToggleBlock } from '../extensions/richBlocks'
import { TableKeyboard } from '../extensions/tableKeyboard'
import { CodeHighlight } from '../extensions/codeBlock'
import { CodeBlockNavigation } from '../extensions/codeBlockNavigation'
import { CodeBlockIndent } from '../extensions/codeBlockIndent'
import { ListKeyboard } from '../extensions/listKeyboard'
import { BlockIdentity } from '../extensions/blockIdentity'
import { WikiLink, type WikiLinkTarget } from '../extensions/wikiLink'
import { BlockReference, type BlockReferenceTarget } from '../extensions/blockReference'
import { BlockEmbed } from '../extensions/blockEmbed'
import { Footnote } from '../extensions/footnote'
import { FindHighlights } from '../extensions/findHighlights'
import { createDragHandlePlugin } from './dragHandle'
import { translate } from '../../i18n'

const DragHandle = Extension.create({
  name: 'dragHandle',
  addProseMirrorPlugins() {
    return [createDragHandlePlugin()]
  },
})

export interface EditorFeatureOptions {
  /** Fold buttons on H1–H3. Disabled hides them and ignores stored folds. */
  foldHeadings?: boolean
  /** Restored collapsed heading identities for the open document. */
  initialFolds?: readonly string[]
  onFoldsChanged?: (folds: string[]) => void
  /** Block-level line numbers. */
  lineNumbers?: boolean
  /** Called when an internal `[[link]]` is clicked. */
  onOpenWikiLink?: (target: WikiLinkTarget) => void
  /** Called when an inline block reference is clicked. */
  onOpenBlock?: (target: BlockReferenceTarget) => void
  /** Called when a footnote marker is clicked. */
  onEditFootnote?: (footnote: { id: string; text: string; number: number }) => void
}

/**
 * True when the node at `pos` sits inside a table cell, so the body
 * placeholder stays out of grids.
 */
export function isInsideTable(editor: Editor, pos: number): boolean {
  // Placeholder decorations are recalculated while ProseMirror is applying a
  // transaction. During that window editor.state can still refer to the
  // previous document, while the position belongs to the document being
  // decorated. A newly inserted table can therefore report a position beyond
  // the old document's content size. Treat that transient position as outside
  // a table instead of letting Node.resolve throw and abort the transaction.
  const doc = editor.state.doc
  if (!Number.isInteger(pos) || pos < 0 || pos > doc.content.size) return false

  const $pos = doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.name === 'table') return true
  }
  return false
}

export function createEditorExtensions(options: EditorFeatureOptions = {}) {
  const foldHeadings = options.foldHeadings ?? true
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: false,
      underline: false,
      undoRedo: false,
      codeBlock: { enableTabIndentation: false, exitOnTripleEnter: false, exitOnArrowUp: false },
    }),
    ListKeyboard,
    // Register history explicitly instead of relying on StarterKit's bundled default.
    // Table commands use the same @tiptap/pm/history package to create undo boundaries.
    UndoRedo.configure({ depth: 200, newGroupDelay: 420 }),
    Underline,
    Link.configure({
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
      HTMLAttributes: {
        rel: 'noopener noreferrer nofollow',
        target: '_blank',
      },
    }),
    WikiLink.configure({ onOpen: options.onOpenWikiLink }),
    BlockReference.configure({ onOpen: options.onOpenBlock }),
    BlockEmbed,
    Footnote.configure({ onEdit: options.onEditFootnote }),
    BlockIdentity,
    TextStyle,
    FontSize,
    Color,
    Highlight,
    Subscript,
    Superscript,
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    BlockFormat,
    MathBlock,
    DiagramBlock,
    CalloutBlock,
    ToggleBlock,
    ColumnsBlock,
    Column,
    ShizhiImage,
    TableKit.configure({ table: { resizable: true } }),
    // After TableKit, so its own keymap gets first refusal.
    TableKeyboard,
    TaskList,
    TaskItem.configure({ nested: true }),
    MarkdownShortcuts,
    Attachment,
    CharacterCount,
    CodeHighlight,
    CodeBlockNavigation,
    CodeBlockIndent,
    FindHighlights,
    FoldHeadings.configure({
      levels: foldHeadings ? [1, 2, 3, 4, 5, 6] : [],
      initialFolds: options.initialFolds ?? [],
      onFoldsChanged: options.onFoldsChanged,
    }),
    FoldCommands,
    BlockNumbers.configure({ enabled: options.lineNumbers ?? false }),
    DragHandle,
    Placeholder.configure({
      // Cells get no hint: "开始记录此刻的想法…" inside a grid reads as leftover
      // body text. An empty string still marks the node as empty for layout,
      // it just draws nothing.
      placeholder: ({ editor, node, pos }) => {
        if (node.type.name === 'heading') return translate('editor.placeholder.heading')
        if (isInsideTable(editor, pos)) return ''
        return node.type.name === 'paragraph' ? translate('editor.placeholder.body') : ''
      },
      showOnlyWhenEditable: true,
      includeChildren: true,
    }),
  ]
}
