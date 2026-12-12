/** Run value name shared by the app, the installer and the uninstaller. */
export const AUTO_LAUNCH_RUN_KEY_NAME = '拾知'

/**
 * Names earlier versions wrote to HKCU\...\Run: Electron's default is the
 * AppUserModelId, and older builds also used `electron.app.<name>`. They are
 * cleared at startup so an upgrade keeps a single, manageable entry.
 */
export const LEGACY_AUTO_LAUNCH_RUN_KEY_NAMES = [
  'com.knowgather.shizhi',
  'electron.app.拾知',
  'electron.app.shizhi',
] as const
