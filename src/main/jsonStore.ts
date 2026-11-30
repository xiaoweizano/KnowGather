import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

interface StoreFile<T> {
  schemaVersion: 1
  data: T
}

/**
 * A single JSON document in `userData`, written atomically.
 *
 * Assistant conversations and user journal templates used to live in the
 * renderer's localStorage: outside the data folder, outside the export, and
 * gone when the Chromium profile is cleared. They are user content, so they
 * belong next to the library.
 *
 * Reads never throw: a missing or corrupt file yields `fallback`, and the next
 * write replaces it.
 */
export class JsonDocumentStore<T> {
  private writeQueue: Promise<void> = Promise.resolve()
  private cached: T | null = null

  constructor(
    private readonly userDataDir: string,
    private readonly fileName: string,
    private readonly fallback: () => T,
  ) {}

  private get filePath(): string {
    return path.join(this.userDataDir, this.fileName)
  }

  get(): Promise<T> {
    return this.enqueue(async () => {
      if (this.cached !== null) return this.cached
      let raw: string
      try {
        raw = await readFile(this.filePath, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          this.cached = this.fallback()
          return this.cached
        }
        throw error
      }
      try {
        const parsed = JSON.parse(raw) as Partial<StoreFile<T>>
        this.cached = parsed && 'data' in parsed ? (parsed.data as T) : this.fallback()
      } catch {
        this.cached = this.fallback()
      }
      return this.cached
    })
  }

  set(data: T): Promise<void> {
    return this.enqueue(async () => {
      this.cached = data
      await mkdir(this.userDataDir, { recursive: true })
      const payload: StoreFile<T> = { schemaVersion: 1, data }
      const temporaryPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`
      await writeFile(temporaryPath, JSON.stringify(payload, null, 2), 'utf8')
      await rename(temporaryPath, this.filePath)
    })
  }

  private enqueue<R>(task: () => Promise<R>): Promise<R> {
    const result = this.writeQueue.then(task)
    this.writeQueue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}
