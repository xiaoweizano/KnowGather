import { buildEmbeddingRequest, type AiProviderConfig } from '../shared/ai.js'

export const MAX_EMBEDDING_INPUTS = 16
export const MAX_EMBEDDING_INPUT_CHARS = 8000

export interface EmbeddingOptions {
  fetchImpl?: typeof fetch
  signal?: AbortSignal
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 30_000

/**
 * Sends one batch to an OpenAI-compatible `/embeddings` endpoint.
 *
 * Inputs are truncated and the batch is capped by the caller; a provider that
 * returns a different number of vectors than inputs is treated as a failure
 * rather than silently pairing the wrong text with the wrong vector.
 */
export async function embedTexts(
  config: AiProviderConfig,
  inputs: readonly string[],
  options: EmbeddingOptions = {},
): Promise<number[][]> {
  if (!inputs.length) return []
  if (inputs.length > MAX_EMBEDDING_INPUTS) {
    throw new Error(`一次最多嵌入 ${MAX_EMBEDDING_INPUTS} 段文本`)
  }
  const cleaned = inputs.map((text) => text.trim().slice(0, MAX_EMBEDDING_INPUT_CHARS))
  if (cleaned.some((text) => !text)) throw new Error('嵌入文本不能为空')

  const request = buildEmbeddingRequest(config, cleaned)
  const fetchImpl = options.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const forwardAbort = (): void => controller.abort()
  options.signal?.addEventListener('abort', forwardAbort, { once: true })

  try {
    const response = await fetchImpl(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: controller.signal,
    })
    if (!response.ok) {
      const detail = await safeText(response)
      throw new Error(`嵌入接口返回 HTTP ${response.status}${detail ? `：${detail}` : ''}`)
    }
    const payload = await response.json() as unknown
    return parseEmbeddings(payload, cleaned.length)
  } catch (error) {
    if (controller.signal.aborted && !options.signal?.aborted) throw new Error('嵌入请求超时')
    throw error
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', forwardAbort)
  }
}

export function parseEmbeddings(payload: unknown, expected: number): number[][] {
  if (!isRecord(payload)) throw new Error('嵌入接口返回了非对象响应')
  const data = payload.data
  if (!Array.isArray(data)) throw new Error('嵌入接口缺少 data 字段')
  if (data.length !== expected) throw new Error('嵌入接口返回的向量数量与输入不一致')
  const vectors: number[][] = []
  let dimensions = 0
  for (const entry of data) {
    if (!isRecord(entry) || !Array.isArray(entry.embedding)) {
      throw new Error('嵌入接口返回了无效向量')
    }
    const vector = entry.embedding.map((value) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('嵌入向量包含非数值')
      return value
    })
    if (!vector.length) throw new Error('嵌入向量为空')
    if (!dimensions) dimensions = vector.length
    if (vector.length !== dimensions) throw new Error('嵌入向量维度不一致')
    vectors.push(vector)
  }
  return vectors
}

/** Cosine similarity; falls back to 0 for a zero-length vector. */
export function cosineSimilarity(left: readonly number[], right: readonly number[]): number {
  const length = Math.min(left.length, right.length)
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let index = 0; index < length; index += 1) {
    const a = left[index] ?? 0
    const b = right[index] ?? 0
    dot += a * b
    leftNorm += a * a
    rightNorm += b * b
  }
  if (leftNorm === 0 || rightNorm === 0) return 0
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm))
}

async function safeText(response: Response): Promise<string> {
  try {
    const text = await response.text()
    return text.slice(0, 180).replace(/\s+/g, ' ').trim()
  } catch {
    return ''
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}