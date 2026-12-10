import { access, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

/** Written before relaunch; the next process removes the old profile after all
 * writers in the current process have stopped. */
export const RESET_USER_DATA_MARKER = '.shizhi-reset-pending'

/**
 * Completes a reset requested by the previous process.
 *
 * Deferring deletion until the next launch avoids racing autosave, background
 * indexing, and other services that may still be writing during shutdown.
 */
export async function clearPendingUserDataReset(userDataDir: string): Promise<boolean> {
  try {
    await access(join(userDataDir, RESET_USER_DATA_MARKER))
  } catch {
    return false
  }

  await rm(userDataDir, { recursive: true, force: true })
  await mkdir(userDataDir, { recursive: true })
  return true
}
