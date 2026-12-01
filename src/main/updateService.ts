import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { normalizeFeedUrl, type UpdateCheckResult, type UpdateDownloadResult, type UpdateProgress } from '../shared/settings.js'

export interface UpdateFeedDocument {
  version?: unknown
  url?: unknown
  notes?: unknown
}

export interface UpdateCheckOptions {
  feedUrl: string | null | undefined
  currentVersion: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 8000
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000
const MAX_UPDATE_BYTES = 1024 * 1024 * 1024
const UPDATE_EXTENSIONS = ['.exe', '.msi', '.dmg', '.zip', '.appimage', '.deb', '.rpm']

export interface UpdateDownloadOptions {
  url: string
  directory: string
  fetchImpl?: typeof fetch
  onProgress?: (progress: UpdateProgress) => void
  signal?: AbortSignal
  timeoutMs?: number
}

/**
 * Downloads an installer to a temporary directory and stops there.
 *
 * Nothing is executed here: the caller shows the path and hands it to the OS
 * only after the user confirms. The URL must be http(s) and the file name must
 * carry an installer extension, so a misconfigured feed cannot drop an
 * arbitrary file type into the update folder.
 */
export async function downloadUpdate(options: UpdateDownloadOptions): Promise<UpdateDownloadResult> {
  const url = normalizeFeedUrl(options.url)
  if (!url) throw new Error('更新地址无效')
  const extension = updateExtension(url)
  if (!extension) throw new Error('更新文件类型不受支持')
  await mkdir(options.directory, { recursive: true })
  const target = path.join(
    options.directory,
    `shizhi-update-${Date.now()}-${randomUUID().slice(0, 8)}${extension}`,
  )

  const fetchImpl = options.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS)
  const forwardAbort = (): void => controller.abort()
  options.signal?.addEventListener('abort', forwardAbort, { once: true })

  try {
    const response = await fetchImpl(url, { redirect: 'follow', signal: controller.signal })
    if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}`)
    const lengthHeader = Number(response.headers.get('content-length'))
    const total = Number.isFinite(lengthHeader) && lengthHeader > 0 ? lengthHeader : null
    if (total !== null && total > MAX_UPDATE_BYTES) throw new Error('更新包过大')
    if (!response.body) throw new Error('更新包响应为空')

    const writer = createWriteStream(target)
    const reader = response.body.getReader()
    let received = 0
    let lastReport = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        received += value.byteLength
        if (received > MAX_UPDATE_BYTES) throw new Error('更新包过大')
        writer.write(Buffer.from(value))
        const now = Date.now()
        if (now - lastReport > 150) {
          lastReport = now
          options.onProgress?.({ received, total })
        }
      }
      await new Promise<void>((resolve, reject) => {
        writer.end(() => resolve())
        writer.on('error', reject)
      })
    } catch (error) {
      writer.destroy()
      await rm(target, { force: true }).catch(() => undefined)
      throw error
    }
    if (received === 0) throw new Error('更新包为空')
    options.onProgress?.({ received, total: total ?? received })
    return { saved: true, path: target }
  } catch (error) {
    if (controller.signal.aborted && !options.signal?.aborted) throw new Error('下载超时')
    throw error
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', forwardAbort)
  }
}

/** True when `filePath` sits directly inside `directory` and looks like an installer. */
export function isDownloadedUpdate(filePath: string, directory: string): boolean {
  const resolved = path.resolve(filePath)
  const inside = path.relative(path.resolve(directory), resolved)
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) return false
  return Boolean(updateExtension(resolved))
}

function updateExtension(value: string): string | null {
  let pathname = value
  try {
    pathname = new URL(value).pathname
  } catch {
    // A plain file path: use it as-is.
  }
  const extension = path.extname(pathname).toLowerCase()
  return UPDATE_EXTENSIONS.includes(extension) ? extension : null
}

/**
 * Checks a user-configured update feed.
 *
 * There is no bundled update server, so this deliberately reports
 * `not-configured` rather than pretending to have checked. When a feed is set,
 * the JSON it returns is compared against the running version and the download
 * URL is surfaced to the user; nothing is downloaded or installed silently.
 */
export async function checkForUpdates(options: UpdateCheckOptions): Promise<UpdateCheckResult> {
  const feedUrl = normalizeFeedUrl(options.feedUrl)
  if (!feedUrl) {
    return {
      status: 'not-configured',
      currentVersion: options.currentVersion,
    }
  }

  const fetchImpl = options.fetchImpl ?? fetch
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS) : null

  try {
    const response = await fetchImpl(feedUrl, {
      headers: { accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    })
    if (!response.ok) {
      return {
        status: 'error',
        currentVersion: options.currentVersion,
        message: `HTTP ${response.status}`,
      }
    }
    const payload = await response.json() as UpdateFeedDocument
    return interpretFeed(payload, options.currentVersion, feedUrl)
  } catch (error) {
    return {
      status: 'error',
      currentVersion: options.currentVersion,
      message: error instanceof Error ? error.message : String(error),
    }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function interpretFeed(
  payload: UpdateFeedDocument,
  currentVersion: string,
  feedUrl: string,
): UpdateCheckResult {
  const latestVersion = typeof payload.version === 'string' ? payload.version.trim() : ''
  if (!latestVersion) {
    return { status: 'error', currentVersion, message: 'Feed has no version field' }
  }
  const notes = typeof payload.notes === 'string' ? payload.notes.slice(0, 4000) : undefined
  const url = typeof payload.url === 'string' && /^https?:\/\//i.test(payload.url.trim())
    ? payload.url.trim()
    : undefined

  if (compareVersions(latestVersion, currentVersion) <= 0) {
    return { status: 'up-to-date', currentVersion, latestVersion }
  }
  return {
    status: 'available',
    currentVersion,
    latestVersion,
    ...(url ? { url } : {}),
    ...(notes ? { notes } : {}),
    ...(url ? {} : { message: `No download URL in ${feedUrl}` }),
  }
}

/**
 * Numeric, segment-wise comparison of dotted versions. A missing segment counts
 * as zero (`1.2` == `1.2.0`), and a prerelease suffix (`1.2.0-beta`) sorts
 * below its release (`1.2.0`) as semver expects.
 */
export function compareVersions(left: string, right: string): number {
  const parse = (value: string): { numbers: number[]; prerelease: boolean } => {
    const cleaned = value.replace(/^v/i, '')
    const [core, ...rest] = cleaned.split('-')
    const numbers = (core ?? '')
      .split(/[.+]/)
      .map((segment) => {
        const match = /^\d+/.exec(segment)
        return match ? Number(match[0]) : 0
      })
    return { numbers, prerelease: rest.length > 0 }
  }

  const a = parse(left)
  const b = parse(right)
  const length = Math.max(a.numbers.length, b.numbers.length)
  for (let index = 0; index < length; index += 1) {
    const difference = (a.numbers[index] ?? 0) - (b.numbers[index] ?? 0)
    if (difference !== 0) return difference > 0 ? 1 : -1
  }
  // Same numeric core: a prerelease is older than the final release.
  if (a.prerelease !== b.prerelease) return a.prerelease ? -1 : 1
  return 0
}
