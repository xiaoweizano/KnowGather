import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_AI_CONFIG, normalizeAiConfig, type AiProviderConfig } from '../shared/ai.js'

/**
 * An opaque transform for the provider key.
 *
 * Electron's `safeStorage` is the intended implementation (DPAPI on Windows,
 * Keychain on macOS). It lives behind an interface because this store is also
 * loaded in plain Node during tests, where safeStorage does not exist.
 */
export interface SecretCodec {
  encrypt(plain: string): string
  decrypt(stored: string): string
  available: boolean
}

interface AiConfigFile {
  schemaVersion: 1 | 2
  config: AiProviderConfig
}

const ENCRYPTED_PREFIX = 'safe:'

/**
 * Stores the AI provider connection (endpoint, key, model, prompt).
 *
 * Kept in its own file rather than inside `shizhi-settings.json`: that file is
 * copied into diagnostics-friendly places and sent to `onSettingsChanged`
 * listeners, and an API key must not follow either path. Written with the same
 * atomic replace as the other stores so a crash cannot truncate the file.
 *
 * With a codec the key is encrypted at rest (schema 2); a plain-text key from
 * an older build is encrypted on the next save.
 */
export class AiConfigStore {
  private writeQueue: Promise<void> = Promise.resolve()
  private cached: AiProviderConfig | null = null

  constructor(
    private readonly userDataDir: string,
    private readonly codec?: SecretCodec,
  ) {}

  private get filePath(): string {
    return path.join(this.userDataDir, 'shizhi-ai.json')
  }

  get(): Promise<AiProviderConfig> {
    return this.enqueue(async () => {
      if (this.cached) return { ...this.cached }
      this.cached = await this.read()
      return { ...this.cached }
    })
  }

  save(config: AiProviderConfig): Promise<AiProviderConfig> {
    return this.enqueue(async () => {
      const next = normalizeAiConfig(config)
      this.cached = next
      await this.write(next)
      return { ...next }
    })
  }

  /** True when the key is currently encrypted at rest. */
  async keyEncrypted(): Promise<boolean> {
    if (!this.codec?.available) return false
    try {
      const parsed = JSON.parse(await readFile(this.filePath, 'utf8')) as Partial<AiConfigFile>
      return parsed.schemaVersion === 2
    } catch {
      return false
    }
  }

  private async read(): Promise<AiProviderConfig> {
    let raw: string
    try {
      raw = await readFile(this.filePath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULT_AI_CONFIG }
      throw error
    }
    try {
      const parsed = JSON.parse(raw) as { schemaVersion?: number; config?: Record<string, unknown> }
      const config = this.decode(parsed.config ?? {})
      return normalizeAiConfig(config)
    } catch {
      // A corrupt file must not stop the assistant from being reconfigured.
      return { ...DEFAULT_AI_CONFIG }
    }
  }

  /** Decrypts `apiKey` in place when it was written by a codec-equipped build. */
  private decode(config: Record<string, unknown>): Record<string, unknown> {
    const key = config.apiKey
    if (typeof key !== 'string' || !key.startsWith(ENCRYPTED_PREFIX)) return config
    const ciphertext = key.slice(ENCRYPTED_PREFIX.length)
    try {
      return { ...config, apiKey: this.codec?.decrypt(ciphertext) ?? '' }
    } catch {
      // The DPAPI key can change with a Windows profile; the user re-enters it.
      return { ...config, apiKey: '' }
    }
  }

  private async write(config: AiProviderConfig): Promise<void> {
    await mkdir(this.userDataDir, { recursive: true })
    const encrypted = Boolean(this.codec?.available) && config.apiKey.length > 0
    const payload: AiConfigFile = {
      schemaVersion: encrypted ? 2 : 1,
      config: encrypted
        ? { ...config, apiKey: `${ENCRYPTED_PREFIX}${this.codec!.encrypt(config.apiKey)}` }
        : config,
    }
    const temporaryPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`
    await writeFile(temporaryPath, JSON.stringify(payload, null, 2), 'utf8')
    await rename(temporaryPath, this.filePath)
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(task)
    this.writeQueue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}
