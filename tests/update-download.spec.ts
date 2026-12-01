import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { downloadUpdate, isDownloadedUpdate } from '../src/main/updateService'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function serve(body: Buffer | string): Promise<{ url: string; close: () => Promise<void> }> {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(body)
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': payload.byteLength })
    response.end(payload)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return {
    url: `http://127.0.0.1:${port}/KnowGather-Setup.exe`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

describe('update download', () => {
  it('streams an installer into the update folder and reports progress', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'shizhi-update-'))
    directories.push(directory)
    const server = await serve('installer-bytes')
    const progress: number[] = []
    try {
      const result = await downloadUpdate({
        url: server.url,
        directory,
        onProgress: (event) => progress.push(event.received),
      })
      expect(result.saved).toBe(true)
      expect(result.path).toMatch(/\.exe$/)
      expect(await readFile(result.path!, 'utf8')).toBe('installer-bytes')
      expect(progress.at(-1)).toBeGreaterThan(0)
      expect(isDownloadedUpdate(result.path!, directory)).toBe(true)
    } finally {
      await server.close()
    }
  })

  it('rejects a non-installer extension and a path outside the folder', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'shizhi-update-'))
    directories.push(directory)
    await expect(downloadUpdate({ url: 'https://example.com/notes.txt', directory }))
      .rejects.toThrow(/类型/)
    expect(isDownloadedUpdate(path.join(directory, '..', 'evil.exe'), directory)).toBe(false)
    expect(isDownloadedUpdate(path.join(directory, 'setup.exe'), directory)).toBe(true)
  })
})