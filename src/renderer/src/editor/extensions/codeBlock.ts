import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { highlight } from '../core/syntaxHighlight'

const PLUGIN_KEY = new PluginKey('shizhi-code-highlight')

/**
 * Syntax colouring for code blocks.
 *
 * Implemented as a decoration plugin rather than a custom node view: the
 * default `pre > code` rendering stays in place, so the text keeps editing
 * normally (caret, IME, undo) and `getHTML()` still produces clean markup for
 * export and PDF. Colour is purely view state that the document never stores —
 * which also means a highlighted block round-trips to the same JSON.
 *
 * Decorations are rebuilt when the document changes. Tokenizing a few hundred
 * kilobytes per keystroke costs a couple of milliseconds, and an incremental
 * version would have to track mapped ranges for every edit, which is a lot of
 * machinery for a decorative feature.
 */
export const CodeHighlight = Extension.create({
  name: 'codeHighlight',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: PLUGIN_KEY,
        state: {
          init: (_config, state) => buildDecorations(state.doc),
          apply: (transaction, previous) =>
            transaction.docChanged ? buildDecorations(transaction.doc) : previous,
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

function buildDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') return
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
