import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { TiptapDocument, TiptapNode } from '../src/shared/document'
import { decodeTiptapDocument, encodeTiptapDocument } from '../src/shared/protobufDocument'

function createBenchmarkDocument(): TiptapDocument {
  const content: TiptapNode[] = []
  for (let index = 0; index < 180; index += 1) {
    content.push({
      type: 'heading',
      attrs: { level: index % 3 + 1, textAlign: 'left', id: `heading-${index}` },
      content: [{ type: 'text', text: `第 ${index + 1} 节：知识管理与编辑器性能验证`, marks: [{ type: 'bold' }] }],
    })
    content.push({
      type: 'paragraph',
      content: [{
        type: 'text',
        text: '这是一段用于测量中文正文序列化体积的内容。包含常见标点、English text、数字 123456，以及反复出现的节点字段。',
        marks: index % 2 ? [{ type: 'italic' }] : [{ type: 'textStyle', attrs: { color: '#6558d3', fontSize: '16px' } }],
      }],
    })
    if (index % 12 === 0) {
      content.push({ type: 'codeBlock', attrs: { language: 'typescript', lineNumbers: true }, content: [{ type: 'text', text: 'export function greet(name: string) {\n  return greeting(name)\n}' }] })
      content.push({ type: 'table', content: [{ type: 'tableRow', content: [
        { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: '字段' }] }] },
        { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: '说明' }] }] },
      ] }] })
      content.push({ type: 'image', attrs: { src: 'shizhi-attachment://asset-123', alt: '架构示意图', title: null, width: '72%', align: 'center' } })
      content.push({ type: 'mathBlock', attrs: { latex: 'E = mc^2', numbered: false, customExtensionFlag: { enabled: true } } })
    }
  }
  return { type: 'doc', content }
}

describe('experimental Protobuf document codec', () => {
  it('round-trips dynamic attrs, explicit nulls and empty fields', () => {
    const source: TiptapDocument = { type: 'doc', content: [
      { type: 'paragraph', attrs: null, content: [], marks: [] },
      { type: 'text', text: '', marks: [{ type: 'bold', attrs: {} }] },
      { type: 'customNode', attrs: { unknownExtension: { nested: [1, '中文', null] } } },
    ] }
    expect(decodeTiptapDocument(encodeTiptapDocument(source))).toEqual(source)
  })

  it('round-trips a large mixed-content document without losing extension data', () => {
    const source = createBenchmarkDocument()
    expect(decodeTiptapDocument(encodeTiptapDocument(source))).toEqual(source)
  })

  it('reports JSON, Protobuf and gzip sizes for a representative long document', () => {
    const source = createBenchmarkDocument()
    const json = Buffer.from(JSON.stringify(source), 'utf8')
    const protobuf = encodeTiptapDocument(source)
    const jsonGzip = gzipSync(json), protobufGzip = gzipSync(protobuf)
    const iterations = 100
    const jsonEncodeStart = performance.now()
    for (let index = 0; index < iterations; index += 1) JSON.stringify(source)
    const jsonEncodeMs = performance.now() - jsonEncodeStart
    const protoEncodeStart = performance.now()
    for (let index = 0; index < iterations; index += 1) encodeTiptapDocument(source)
    const protoEncodeMs = performance.now() - protoEncodeStart
    const jsonDecodeStart = performance.now()
    for (let index = 0; index < iterations; index += 1) JSON.parse(json.toString('utf8'))
    const jsonDecodeMs = performance.now() - jsonDecodeStart
    const protoDecodeStart = performance.now()
    for (let index = 0; index < iterations; index += 1) decodeTiptapDocument(protobuf)
    const protoDecodeMs = performance.now() - protoDecodeStart
    console.info('[protobuf benchmark]', {
      iterations,
      jsonBytes: json.byteLength,
      protobufBytes: protobuf.byteLength,
      rawReductionPercent: ((1 - protobuf.byteLength / json.byteLength) * 100).toFixed(1),
      jsonGzipBytes: jsonGzip.byteLength,
      protobufGzipBytes: protobufGzip.byteLength,
      gzipReductionPercent: ((1 - protobufGzip.byteLength / jsonGzip.byteLength) * 100).toFixed(1),
      jsonEncodeMs: jsonEncodeMs.toFixed(1),
      protobufEncodeMs: protoEncodeMs.toFixed(1),
      jsonDecodeMs: jsonDecodeMs.toFixed(1),
      protobufDecodeMs: protoDecodeMs.toFixed(1),
    })
    expect(decodeTiptapDocument(protobuf)).toEqual(source)
    expect(protobuf.byteLength).toBeLessThan(json.byteLength)
  })

  it('rejects unsupported schema versions and truncated payloads', () => {
    expect(() => decodeTiptapDocument(Uint8Array.from([8, 2]))).toThrow(/schema version/)
    expect(() => decodeTiptapDocument(Uint8Array.from([8, 1, 18, 5, 1]))).toThrow(/Truncated/)
  })
})
