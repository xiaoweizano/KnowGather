import { createHash } from 'node:crypto'
import type { CategoryRecord, RecordKind, TiptapDocument } from '../../shared/document.js'

export const SYNC_FORMAT = 'shizhi-sync'
export const SYNC_VERSION = 1

export interface SyncManifestEntry {
  version: number
  revision: number
  updatedAt: string
  deletedAt: string | null
  /** Content hash used to skip identical records without reading bodies. */
  hash: string
}

export interface SyncManifest {
  format: typeof SYNC_FORMAT
  version: typeof SYNC_VERSION
  deviceId: string
  deviceName: string
  generatedAt: string
  documents: Record<string, SyncManifestEntry>
  journals: Record<string, SyncManifestEntry>
  categories: CategoryRecord[]
}

export function syncKey(kind: RecordKind, id: string): string {
  return `${kind}:${id}`
}

export function recordHash(content: TiptapDocument): string {
  return createHash('sha256').update(JSON.stringify(content)).digest('hex')
}

export function conflictTitle(title: string, now = new Date()): string {
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} `
    + `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  return `${title}（冲突副本 ${stamp}）`
}

/** Rejects a manifest that is not ours or is structurally unusable. */
export function parseManifest(value: unknown): SyncManifest | null {
  if (!isRecord(value)) return null
  if (value.format !== SYNC_FORMAT || value.version !== SYNC_VERSION) return null
  if (typeof value.deviceId !== 'string' || !value.deviceId) return null
  if (typeof value.deviceName !== 'string') return null
  if (typeof value.generatedAt !== 'string') return null
  return {
    format: SYNC_FORMAT,
    version: SYNC_VERSION,
    deviceId: value.deviceId,
    deviceName: value.deviceName,
    generatedAt: value.generatedAt,
    documents: parseEntries(value.documents),
    journals: parseEntries(value.journals),
    categories: Array.isArray(value.categories)
      ? value.categories.filter(isCategoryRecord)
      : [],
  }
}

function parseEntries(value: unknown): Record<string, SyncManifestEntry> {
  const output: Record<string, SyncManifestEntry> = {}
  if (!isRecord(value)) return output
  for (const [id, raw] of Object.entries(value)) {
    if (!isRecord(raw)) continue
    if (typeof raw.version !== 'number' || typeof raw.updatedAt !== 'string') continue
    output[id] = {
      version: raw.version,
      revision: typeof raw.revision === 'number' ? raw.revision : 0,
      updatedAt: raw.updatedAt,
      deletedAt: typeof raw.deletedAt === 'string' ? raw.deletedAt : null,
      hash: typeof raw.hash === 'string' ? raw.hash : '',
    }
  }
  return output
}

function isCategoryRecord(value: unknown): value is CategoryRecord {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.name === 'string'
    && typeof value.createdAt === 'string'
    && typeof value.updatedAt === 'string'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}