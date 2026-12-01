import type { RecordKind, TiptapDocument, TiptapNode } from './document.js'

/**
 * Internal links are inline `wikiLink` nodes whose `targetId` points at a
 * document or journal. The index stores the ids so backlinks can be answered
 * from the index alone, without opening every body.
 */
export const WIKI_LINK_NODE = 'wikiLink'

export interface WikiLinkTarget {
  id: string
  kind: RecordKind
}

/** Every distinct internal-link target in document order. */
export function extractWikiLinkTargets(content: TiptapDocument): WikiLinkTarget[] {
  const targets: WikiLinkTarget[] = []
  const seen = new Set<string>()
  const visit = (node: TiptapNode): void => {
    if (node.type === WIKI_LINK_NODE) {
      const id = typeof node.attrs?.targetId === 'string' ? node.attrs.targetId.trim() : ''
      if (id && !seen.has(id)) {
        seen.add(id)
        targets.push({ id, kind: node.attrs?.kind === 'journal' ? 'journal' : 'document' })
      }
    }
    // `blockReference` (added later) also points at a document; counting it here
    // keeps backlinks correct without a second index field.
    if (node.type === 'blockReference') {
      const id = typeof node.attrs?.docId === 'string' ? node.attrs.docId.trim() : ''
      if (id && !seen.has(id)) {
        seen.add(id)
        targets.push({ id, kind: 'document' })
      }
    }
    node.content?.forEach(visit)
  }
  content.content.forEach(visit)
  return targets
}

/** Ids only, which is what the schema-v4 index stores. */
export function extractWikiLinks(content: TiptapDocument): string[] {
  return extractWikiLinkTargets(content).map((target) => target.id)
}