import type { TiptapDocument, TiptapMark, TiptapNode } from './document'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

class Writer {
  private readonly bytes: number[] = []
  varint(value: number): void {
    let current = value >>> 0
    while (current > 0x7f) { this.bytes.push((current & 0x7f) | 0x80); current >>>= 7 }
    this.bytes.push(current)
  }
  fieldVarint(field: number, value: number): void { this.varint((field << 3) | 0); this.varint(value) }
  fieldBytes(field: number, value: Uint8Array): void {
    this.varint((field << 3) | 2); this.varint(value.length)
    for (const byte of value) this.bytes.push(byte)
  }
  fieldString(field: number, value: string): void { this.fieldBytes(field, encoder.encode(value)) }
  finish(): Uint8Array { return Uint8Array.from(this.bytes) }
}

class Reader {
  private offset = 0
  constructor(private readonly bytes: Uint8Array) {}
  get done(): boolean { return this.offset >= this.bytes.length }
  varint(): number {
    let result = 0, shift = 0
    while (shift < 35) {
      if (this.offset >= this.bytes.length) throw new Error('Truncated Protobuf varint')
      const byte = this.bytes[this.offset++]!
      result |= (byte & 0x7f) << shift
      if ((byte & 0x80) === 0) return result >>> 0
      shift += 7
    }
    throw new Error('Invalid Protobuf varint')
  }
  bytesField(): Uint8Array {
    const length = this.varint(), end = this.offset + length
    if (end > this.bytes.length) throw new Error('Truncated Protobuf field')
    const value = this.bytes.subarray(this.offset, end); this.offset = end; return value
  }
  stringField(): string { return decoder.decode(this.bytesField()) }
  skip(wireType: number): void {
    if (wireType === 0) { this.varint(); return }
    if (wireType === 1) this.offset += 8
    else if (wireType === 2) this.offset += this.varint()
    else if (wireType === 5) this.offset += 4
    else throw new Error(`Unsupported Protobuf wire type: ${wireType}`)
    if (this.offset > this.bytes.length) throw new Error('Truncated unknown Protobuf field')
  }
}

function encodeMark(mark: TiptapMark): Uint8Array {
  const writer = new Writer()
  writer.fieldString(1, mark.type)
  if (Object.prototype.hasOwnProperty.call(mark, 'attrs')) {\n    const attrsJson = JSON.stringify(mark.attrs)\n    if (attrsJson !== undefined) writer.fieldString(2, attrsJson)\n  }
  return writer.finish()
}

function decodeMark(bytes: Uint8Array): TiptapMark {
  const reader = new Reader(bytes)
  let type = ''
  let attrs: Record<string, unknown> | undefined
  while (!reader.done) {
    const tag = reader.varint(), field = tag >>> 3, wire = tag & 7
    if (field === 1 && wire === 2) type = reader.stringField()
    else if (field === 2 && wire === 2) attrs = JSON.parse(reader.stringField()) as Record<string, unknown>
    else reader.skip(wire)
  }
  if (!type) throw new Error('Protobuf mark is missing its type')
  return attrs === undefined ? { type } : { type, attrs }
}

function encodeNode(node: TiptapNode): Uint8Array {
  const writer = new Writer()
  writer.fieldString(1, node.type)
  if (Object.prototype.hasOwnProperty.call(node, 'attrs')) {\n    const attrsJson = JSON.stringify(node.attrs)\n    if (attrsJson !== undefined) writer.fieldString(2, attrsJson)\n  }
  for (const child of node.content ?? []) writer.fieldBytes(3, encodeNode(child))
  for (const mark of node.marks ?? []) writer.fieldBytes(4, encodeMark(mark))
  if (Object.prototype.hasOwnProperty.call(node, 'text')) writer.fieldString(5, node.text ?? '')
  if (Object.prototype.hasOwnProperty.call(node, 'content')) writer.fieldVarint(6, 1)
  if (Object.prototype.hasOwnProperty.call(node, 'marks')) writer.fieldVarint(7, 1)
  if (Object.prototype.hasOwnProperty.call(node, 'text')) writer.fieldVarint(8, 1)
  return writer.finish()
}

function decodeNode(bytes: Uint8Array): TiptapNode {
  const reader = new Reader(bytes)
  let type = ''
  let attrs: Record<string, unknown> | null | undefined
  let text: string | undefined
  const content: TiptapNode[] = [], marks: TiptapMark[] = []
  let hasContent = false, hasMarks = false, hasText = false
  while (!reader.done) {
    const tag = reader.varint(), field = tag >>> 3, wire = tag & 7
    if (field === 1 && wire === 2) type = reader.stringField()
    else if (field === 2 && wire === 2) attrs = JSON.parse(reader.stringField()) as Record<string, unknown> | null
    else if (field === 3 && wire === 2) content.push(decodeNode(reader.bytesField()))
    else if (field === 4 && wire === 2) marks.push(decodeMark(reader.bytesField()))
    else if (field === 5 && wire === 2) text = reader.stringField()
    else if (field === 6 && wire === 0) hasContent = reader.varint() !== 0
    else if (field === 7 && wire === 0) hasMarks = reader.varint() !== 0
    else if (field === 8 && wire === 0) hasText = reader.varint() !== 0
    else reader.skip(wire)
  }
  if (!type) throw new Error('Protobuf node is missing its type')
  const node: TiptapNode = { type }
  if (attrs !== undefined) node.attrs = attrs
  if (hasContent) node.content = content
  if (hasMarks) node.marks = marks
  if (hasText) node.text = text ?? ''
  return node
}

export function encodeTiptapDocument(document: TiptapDocument): Uint8Array {
  const writer = new Writer()
  writer.fieldVarint(1, 1)
  for (const node of document.content) writer.fieldBytes(2, encodeNode(node))
  return writer.finish()
}

export function decodeTiptapDocument(bytes: Uint8Array): TiptapDocument {
  const reader = new Reader(bytes)
  let schemaVersion = 0
  const content: TiptapNode[] = []
  while (!reader.done) {
    const tag = reader.varint(), field = tag >>> 3, wire = tag & 7
    if (field === 1 && wire === 0) schemaVersion = reader.varint()
    else if (field === 2 && wire === 2) content.push(decodeNode(reader.bytesField()))
    else reader.skip(wire)
  }
  if (schemaVersion !== 1) throw new Error(`Unsupported Protobuf document schema version: ${schemaVersion}`)
  return { type: 'doc', content }
}
