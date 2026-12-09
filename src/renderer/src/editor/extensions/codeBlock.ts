import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { highlight } from '../core/syntaxHighlight'

const PLUGIN_KEY = new PluginKey('shizhi-code-highlight')

/** Keep interactive typing responsive in unusually large pasted code blocks. */
export const MAX_HIGHLIGHTED_CODE_BLOCK_LENGTH = 20_000
/** Bound total tokenization work when a document contains many code blocks. */
export const MAX_HIGHLIGHTED_DOCUMENT_CODE_LENGTH = 100_000

/**
 * Syntax colouring for code blocks.
 *
 * Implemented as a decoration plugin rather than a custom node view: the
 * default `pre > code` rendering stays in place, so the text keeps editing
 * normally (caret, IME, undo) and `getHTML()` still produces clean markup for
 * export and PDF. Colour is purely view state that the document never stores —
 * which also means a highlighted block round-trips to the same JSON.
 *
 * Existing decorations are mapped through ordinary document edits. Syntax is
 * retokenized only when a changed range touches a code block; edits elsewhere
 * therefore avoid rescanning every code block on each keystroke.
 */
export const CodeHighlight = Extension.create({
  name: 'codeHighlight',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: PLUGIN_KEY,
        state: {
          init: (_config, state) => buildDecorations(state.doc),
          apply: (transaction, previous, oldState) => {
            if (!transaction.docChanged) return previous
            if (
              !transaction.mapping.maps.length ||
              transaction.mapping.maps.some((map) => {
                let hasChanges = false
                map.forEach(() => {
                  hasChanges = true
                })
                return !hasChanges
              }) ||
              mappingTouchesCodeBlock(transaction, oldState.doc)
            ) {
              return buildDecorations(transaction.doc)
            }
            return previous.map(transaction.mapping, transaction.doc)
          },
        },
        props: {
          decorations(state) {
            return PLUGIN_KEY.getState(state)
          },
        },
      }),
    ]
  },
})

/**
 * Mapping exposes its StepMaps through `maps`; range iteration belongs to
 * each StepMap. Positions are relative to the documents before and after each
 * step, so use the transaction's intermediate documents for multi-step edits.
 */
export function mappingTouchesCodeBlock(
  transaction: Transaction,
  oldDoc: ProseMirrorNode,
): boolean {
  const maps = transaction.mapping.maps
  for (let index = 0; index < maps.length; index += 1) {
    const beforeDoc = transaction.docs[index] ?? oldDoc
    const afterDoc = transaction.docs[index + 1] ?? transaction.doc
    let touchesCodeBlock = false

    const map = maps[index]
    if (!map) continue

    map.forEach((oldStart, oldEnd, newStart, newEnd) => {
      if (
        rangeTouchesCodeBlock(beforeDoc, oldStart, oldEnd) ||
        rangeTouchesCodeBlock(afterDoc, newStart, newEnd)
      ) {
        touchesCodeBlock = true
      }
    })

    if (touchesCodeBlock) return true
  }

  return false
}

/** Includes zero-width insertions at a code block boundary for safe rebuilding. */
export function rangeTouchesCodeBlock(doc: ProseMirrorNode, from: number, to: number): boolean {
  let found = false
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') return
    const end = pos + node.nodeSize
    if (from <= end && to >= pos) {
      found = true
      return false
    }
  })
  return found
}

function buildDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = []
  let remainingBudget = MAX_HIGHLIGHTED_DOCUMENT_CODE_LENGTH
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') return
    const length = node.textContent.length
    if (length > MAX_HIGHLIGHTED_CODE_BLOCK_LENGTH || length > remainingBudget) return
    remainingBudget -= length
    decorations.push(...decorationsFor(pos, node))
  })
  return DecorationSet.create(doc, decorations)
}

function decorationsFor(pos: number, node: ProseMirrorNode): Decoration[] {
  const language = typeof node.attrs.language === 'string' ? node.attrs.language : ''
  if (!language) return []
  const decorations: Decoration[] = []
  // Positions inside the block start just past its opening token.
  const start = pos + 1
  let offset = 0
  for (const token of highlight(node.textContent, language)) {
    const length = token.text.length
    if (token.kind !== 'plain' && length > 0) {
      decorations.push(Decoration.inline(start + offset, start + offset + length, { class: `tok-${token.kind}` }))
    }
    offset += length
  }
  return decorations
}
