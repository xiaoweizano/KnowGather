import type { Editor } from '@tiptap/core'
import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { FindMatch } from '../core/findReplace'

interface FindHighlightsMeta {
  matches: readonly FindMatch[]
  activeIndex: number
}

export const findHighlightsPluginKey = new PluginKey<DecorationSet>('shizhi:find-highlights')

export const FindHighlights = Extension.create({
  name: 'shizhiFindHighlights',

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: findHighlightsPluginKey,
        state: {
          init: () => DecorationSet.empty,
          apply(transaction, previous) {
            const meta = transaction.getMeta(findHighlightsPluginKey) as FindHighlightsMeta | undefined
            if (meta) return buildFindDecorations(transaction.doc, meta.matches, meta.activeIndex)
            return previous.map(transaction.mapping, transaction.doc)
          },
        },
        props: {
          decorations(state) {
            return findHighlightsPluginKey.getState(state) ?? DecorationSet.empty
          },
        },
      }),
    ]
  },
})

export function setFindHighlights(editor: Editor, matches: readonly FindMatch[], activeIndex: number): void {
  if (editor.isDestroyed || !findHighlightsPluginKey.getState(editor.state)) return
  editor.view.dispatch(editor.state.tr.setMeta(findHighlightsPluginKey, { matches, activeIndex } satisfies FindHighlightsMeta))
}

export function buildFindDecorations(
  doc: ProseMirrorNode,
  matches: readonly FindMatch[],
  activeIndex: number,
): DecorationSet {
  const decorations: Decoration[] = []
  matches.forEach((match, index) => {
    if (match.from < 0 || match.to > doc.content.size || match.from >= match.to) return
    decorations.push(Decoration.inline(match.from, match.to, {
      class: index === activeIndex
        ? 'shizhi-find-match shizhi-find-match--active'
        : 'shizhi-find-match',
    }))
  })
  return DecorationSet.create(doc, decorations)
}
