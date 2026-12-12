import { describe, expect, it } from 'vitest'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { clearPendingUserDataReset, hasPendingUserDataReset, RESET_USER_DATA_MARKER } from '../src/main/resetData'

describe('deferred user-data reset', () => {
  it('keeps data untouched when no reset marker exists', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'shizhi-reset-'))
    try {
      const file = path.join(directory, 'keep.json')
      await writeFile(file, 'keep', 'utf8')
      await expect(clearPendingUserDataReset(directory)).resolves.toBe(false)
      await expect(readFile(file, 'utf8')).resolves.toBe('keep')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('removes the old profile only after a reset marker is present', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'shizhi-reset-'))
    try {
      await mkdir(path.join(directory, 'attachments'))
      await writeFile(path.join(directory, 'shizhi-documents.json'), '{"documents":{}}', 'utf8')
      await writeFile(path.join(directory, 'attachments', 'image.png'), 'test', 'utf8')
      await writeFile(path.join(directory, RESET_USER_DATA_MARKER), 'requested', 'utf8')

      await expect(clearPendingUserDataReset(directory)).resolves.toBe(true)
      await expect(access(path.join(directory, 'shizhi-documents.json'))).rejects.toThrow()
      await expect(access(path.join(directory, 'attachments'))).rejects.toThrow()
      await expect(access(path.join(directory, RESET_USER_DATA_MARKER))).rejects.toThrow()
      await expect(access(directory)).resolves.toBeUndefined()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('reports a pending reset when the marker exists', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'shizhi-reset-'))
    try {
      await writeFile(path.join(directory, RESET_USER_DATA_MARKER), 'requested', 'utf8')
      await expect(hasPendingUserDataReset(directory)).resolves.toBe(true)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('reports no pending reset when the marker is absent', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'shizhi-reset-'))
    try {
      await expect(hasPendingUserDataReset(directory)).resolves.toBe(false)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
