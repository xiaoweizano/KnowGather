import { describe, expect, it } from 'vitest'
import { Schema } from '@tiptap/pm/model'
import { buildFindDecorations } from '../src/renderer/src/editor/extensions/findHighlights'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'text*', group: 'block' },
    text: { group: 'inline' },
  },
})

describe('editor find decorations', () => {
  it('highlights all hits and keeps the active hit as a separate range', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('one hit')]),
      schema.node('paragraph', null, [schema.text('another hit')]),
    ])
    const decorations = buildFindDecorations(doc, [
      { from: 5, to: 8 },
      { from: 19, to: 22 },
    ], 1)

    expect(decorations.find().map(({ from, to }) => [from, to])).toEqual([
      [5, 8],
      [19, 22],
    ])
  })

  it('ignores stale or invalid match ranges', () => {
    const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('short')])])
    const decorations = buildFindDecorations(doc, [
      { from: -1, to: 2 },
      { from: 2, to: 99 },
      { from: 3, to: 2 },
    ], 0)

    expect(decorations.find()).toEqual([])
  })
})
