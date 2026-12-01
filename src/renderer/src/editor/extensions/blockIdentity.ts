import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import {
  BLOCK_ID_ATTRIBUTE,
  BLOCK_ID_NODE_TYPES,
  createBlockId,
  isValidBlockId,
} from '@shared/blockIds'

const assignable = new Set<string>(BLOCK_ID_NODE_TYPES)
const blockIdentityKey = new PluginKey('blockIdentity')

/**
 * Gives every top-level block a stable id.
 *
 * New blocks (typed, split, pasted, inserted from a template) get one through
 * `appendTransaction`; a duplicated id is replaced rather than copied, so a
 * reference can never resolve to two blocks. Assignments are kept out of the
 * undo history, and the transaction is marked so the plugin does not loop.
 */
export const BlockIdentity = Extension.create({
  name: 'blockIdentity',

  addGlobalAttributes() {
    return [
      {
        types: [...BLOCK_ID_NODE_TYPES],
        attributes: {
          [BLOCK_ID_ATTRIBUTE]: {
            default: null,
            parseHTML: (element) => element.getAttribute('data-block-id'),
            renderHTML: (attributes) =>
              typeof attributes[BLOCK_ID_ATTRIBUTE] === 'string' && attributes[BLOCK_ID_ATTRIBUTE]
                ? { 'data-block-id': attributes[BLOCK_ID_ATTRIBUTE] }
                : {},
          },
        },
      },
    ]
  },

  onCreate() {
    // The initial document was parsed, not edited, so no transaction has run:
    // nudge the plugin once to fill ids on a freshly opened template.
    this.editor.view.dispatch(this.editor.state.tr.setMeta(blockIdentityKey, true))
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: blockIdentityKey,
        appendTransaction: (transactions, _oldState, state) => {
          const relevant = transactions.some(
            (transaction) => transaction.docChanged || transaction.getMeta(blockIdentityKey),
          )
          if (!relevant) return null

          const seen = new Set<string>()
          const fixes: Array<{ pos: number; attrs: Record<string, unknown> }> = []
          state.doc.forEach((node, offset) => {
            if (!assignable.has(node.type.name)) return
            const current = node.attrs[BLOCK_ID_ATTRIBUTE]
            if (isValidBlockId(current) && !seen.has(current)) {
              seen.add(current)
              return
            }
            const next = createBlockId()
            seen.add(next)
            fixes.push({ pos: offset, attrs: { ...node.attrs, [BLOCK_ID_ATTRIBUTE]: next } })
          })
          if (!fixes.length) return null

          const transaction = state.tr
          for (const fix of fixes) transaction.setNodeMarkup(fix.pos, undefined, fix.attrs)
          transaction.setMeta(blockIdentityKey, true)
          return transaction
        },
      }),
    ]
  },
})