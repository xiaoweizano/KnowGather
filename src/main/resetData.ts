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

  // 杀毒软件或索引器可能短暂持有文件句柄；重试若干次避免删除失败后留下
  // 一个持锁且没有窗口的进程。
  await rm(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  await mkdir(userDataDir, { recursive: true })
  return true
}

/** True when a previous process asked for a reset and has not completed it. */
export async function hasPendingUserDataReset(userDataDir: string): Promise<boolean> {
  try {
    await access(join(userDataDir, RESET_USER_DATA_MARKER))
    return true
  } catch {
    return false
  }
}
