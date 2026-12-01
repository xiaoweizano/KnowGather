import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { AiProviderConfig, EmbeddingStatus } from '../../shared/ai.js'
import { isEmbeddingConfigured } from '../../shared/ai.js'
import type {
  RecordKind,
  SearchCorpusEntry,
  SemanticHit,
} from '../../shared/document.js'
import { cosineSimilarity, embedTexts, MAX_EMBEDDING_INPUTS } from '../embeddingsClient.js'

/**
 * Local vector index for semantic search.
 *
 * One file per record under `shizhi-embeddings/`, plus a manifest that records
 * the embedding model and vector dimension. The model name is part of the
 * content hash: switching models invalidates every vector instead of comparing
 * vectors from two different spaces.
 */

const INDEX_VERSION = 1
const MAX_INDEXED_RECORDS = 5000
const MAX_TEXT_CHARS = 8000

interface Manifest {
  version: number
  model: string
  dimensions: number
  updatedAt: string
}

interface StoredVector {
  id: string
  kind: RecordKind
  model: string
  hash: string
  dimensions: number
  updatedAt: string
  title: string
  excerpt: string
  vector: string
}

interface MemoryVector {
  entry: StoredVector
  values: number[]
}

export interface EmbeddingRepository {
  listSearchCorpus(): Promise<SearchCorpusEntry[]>
}

export class EmbeddingIndexService {
  private manifest: Manifest | null = null
  private vectors: Map<string, MemoryVector> | null = null
  private chain: Promise<void> = Promise.resolve()
  private rerun = false
  private lastError: string | null = null
  private readonly fetchImpl: typeof fetch

  constructor(
    private readonly directory: string,
    private readonly repository: EmbeddingRepository,
    options: { fetchImpl?: typeof fetch } = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  async status(config: AiProviderConfig): Promise<EmbeddingStatus> {
    const enabled = isEmbeddingConfigured(config)
    const model = config.embeddingModel.trim()
    let corpus: SearchCorpusEntry[] = []
    try {
      corpus = await this.repository.listSearchCorpus()
    } catch {
      // Status stays a best-effort report; the index itself still answers.
    }
    if (enabled) await this.load()
    const indexed = enabled
      ? [...(this.vectors?.values() ?? [])].filter((vector) => vector.entry.model === model).length
      : 0
    return {
      enabled,
      model,
      indexed,
      total: Math.min(corpus.length, MAX_INDEXED_RECORDS),
      pending: Math.max(0, Math.min(corpus.length, MAX_INDEXED_RECORDS) - indexed),
      lastError: this.lastError,
    }
  }

  /** Queues an incremental refresh; safe to call on every save. */
  ensureIndex(config: AiProviderConfig): Promise<void> {
    if (!isEmbeddingConfigured(config)) return Promise.resolve()
    this.rerun = true
    this.chain = this.chain.then(async () => {
      if (!this.rerun) return
      this.rerun = false
      try {
        await this.sync(config)
        this.lastError = null
      } catch (error) {
        this.lastError = message(error)
      }
    })
    return this.chain
  }

  /** Deletes the current index and rebuilds from scratch. */
  async rebuild(config: AiProviderConfig): Promise<void> {
    if (!isEmbeddingConfigured(config)) throw new Error('语义检索尚未配置')
    await rm(this.directory, { recursive: true, force: true })
    this.manifest = null
    this.vectors = null
    this.lastError = null
    await this.ensureIndex(config)
    if (this.lastError) throw new Error(this.lastError)
  }

  async search(config: AiProviderConfig, query: string, limit = 20): Promise<SemanticHit[]> {
    if (!isEmbeddingConfigured(config) || !query.trim()) return []
    await this.ensureIndex(config)
    const model = config.embeddingModel.trim()
    const vectors = [...(this.vectors?.values() ?? [])].filter((entry) => entry.entry.model === model)
    if (!vectors.length) return []

    let queryVector: number[]
    try {
      const [embedded] = await embedTexts(config, [query], { fetchImpl: this.fetchImpl })
      if (!embedded) return []
      queryVector = embedded
      this.lastError = null
    } catch (error) {
      this.lastError = message(error)
      return []
    }

    return vectors
      .map((entry) => ({
        id: entry.entry.id,
        kind: entry.entry.kind,
        title: entry.entry.title,
        snippet: entry.entry.excerpt,
        score: Math.max(0, cosineSimilarity(queryVector, entry.values)),
        updatedAt: entry.entry.updatedAt,
      }))
      .sort((left, right) => right.score - left.score || right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, Math.max(1, Math.min(50, limit)))
  }

  /* ------------------------------------------------------------ internals */

  private async sync(config: AiProviderConfig): Promise<void> {
    await this.load()
    const model = config.embeddingModel.trim()
    if (this.manifest && this.manifest.model !== model) {
      // Vectors from another model are meaningless here; start clean.
      await rm(this.directory, { recursive: true, force: true })
      this.manifest = null
      this.vectors = new Map()
    }

    const corpus = (await this.repository.listSearchCorpus())
      .slice(0, MAX_INDEXED_RECORDS)
    const wanted = new Map<string, { entry: SearchCorpusEntry; hash: string }>()
    for (const entry of corpus) {
      wanted.set(key(entry.kind, entry.id), { entry, hash: contentHash(model, entry) })
    }

    for (const [vectorKey, vector] of [...(this.vectors ?? new Map())]) {
      const target = wanted.get(vectorKey)
      if (!target || target.hash !== vector.entry.hash || vector.entry.model !== model) {
        this.vectors?.delete(vectorKey)
        await rm(this.entryPath(vector.entry.kind, vector.entry.id), { force: true })
      }
    }

    const missing = [...wanted.entries()]
      .filter(([vectorKey]) => !this.vectors?.has(vectorKey))
      .map(([, value]) => value)
    if (!missing.length) {
      if (!this.manifest) await this.writeManifest({ version: INDEX_VERSION, model, dimensions: 0, updatedAt: new Date().toISOString() })
      return
    }

    let dimensions = this.manifest?.model === model ? this.manifest.dimensions : 0
    for (let offset = 0; offset < missing.length; offset += MAX_EMBEDDING_INPUTS) {
      const batch = missing.slice(offset, offset + MAX_EMBEDDING_INPUTS)
      const vectors = await embedTexts(
        config,
        batch.map(({ entry }) => embeddingText(entry)),
        { fetchImpl: this.fetchImpl },
      )
      for (const [index, { entry, hash }] of batch.entries()) {
        const values = vectors[index]
        if (!values) continue
        if (!dimensions) dimensions = values.length
        if (values.length !== dimensions) throw new Error('嵌入向量维度与已有索引不一致')
        const stored: StoredVector = {
          id: entry.id,
          kind: entry.kind,
          model,
          hash,
          dimensions,
          updatedAt: entry.updatedAt,
          title: entry.title,
          excerpt: entry.searchText.slice(0, 160),
          vector: encodeVector(values),
        }
        await this.writeEntry(stored)
        this.vectors?.set(key(entry.kind, entry.id), { entry: stored, values })
      }
    }

    await this.writeManifest({
      version: INDEX_VERSION,
      model,
      dimensions,
      updatedAt: new Date().toISOString(),
    })
  }

  private async load(): Promise<void> {
    if (this.vectors) return
    this.vectors = new Map()
    try {
      this.manifest = JSON.parse(await readFile(path.join(this.directory, 'manifest.json'), 'utf8')) as Manifest
    } catch {
      this.manifest = null
    }
    for (const kind of ['document', 'journal'] as const) {
      let names: string[] = []
      try {
        names = await readdir(path.join(this.directory, kind === 'document' ? 'documents' : 'journals'))
      } catch {
        continue
      }
      for (const name of names) {
        if (!name.endsWith('.json')) continue
        try {
          const parsed = JSON.parse(await readFile(
            path.join(this.directory, kind === 'document' ? 'documents' : 'journals', name),
            'utf8',
          )) as StoredVector
          const values = decodeVector(parsed.vector)
          if (!values || !parsed.id || parsed.kind !== kind) continue
          this.vectors.set(key(parsed.kind, parsed.id), { entry: parsed, values })
        } catch {
          // A corrupt vector file is skipped and rewritten on the next sync.
        }
      }
    }
  }

  private entryPath(kind: RecordKind, id: string): string {
    return path.join(this.directory, kind === 'document' ? 'documents' : 'journals', `${id}.json`)
  }

  private async writeEntry(entry: StoredVector): Promise<void> {
    const target = this.entryPath(entry.kind, entry.id)
    await mkdir(path.dirname(target), { recursive: true })
    await atomicWrite(target, JSON.stringify(entry))
  }

  private async writeManifest(manifest: Manifest): Promise<void> {
    await mkdir(this.directory, { recursive: true })
    this.manifest = manifest
    await atomicWrite(path.join(this.directory, 'manifest.json'), JSON.stringify(manifest, null, 2))
  }
}

function key(kind: RecordKind, id: string): string {
  return `${kind}:${id}`
}

function embeddingText(entry: SearchCorpusEntry): string {
  return `${entry.title}\n${entry.tags.join(' ')}\n${entry.searchText}`.slice(0, MAX_TEXT_CHARS)
}

function contentHash(model: string, entry: SearchCorpusEntry): string {
  return createHash('sha256').update(`${model}\n${embeddingText(entry)}`).digest('hex')
}

function encodeVector(values: readonly number[]): string {
  const floats = Float32Array.from(values)
  return Buffer.from(floats.buffer, floats.byteOffset, floats.byteLength).toString('base64')
}

function decodeVector(value: unknown): number[] | null {
  if (typeof value !== 'string' || !value) return null
  try {
    const bytes = Buffer.from(value, 'base64')
    if (bytes.byteLength === 0 || bytes.byteLength % 4 !== 0) return null
    return Array.from(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4))
  } catch {
    return null
  }
}

async function atomicWrite(target: string, contents: string): Promise<void> {
  const temporaryPath = `${target}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporaryPath, contents, 'utf8')
  await rename(temporaryPath, target)
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}