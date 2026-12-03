/**
 * Main-process strings that reach the user outside the renderer: native dialog
 * titles and filters, the tray menu, and the window title.
 *
 * Everything inside the app is translated by the renderer's i18n module; this
 * dictionary is intentionally small and only covers OS-level chrome.
 */
import type { AppLocale } from '../shared/settings.js'

interface MainMessages {
  windowTitle: string
  dialogImportFile: string
  dialogImportArchive: string
  dialogImportFolder: string
  filterSupported: string
  filterAllFiles: string
  filterArchives: string
  filterImages: string
  filterAttachments: string
  dialogPickImages: string
  dialogPickFiles: string
  dialogSaveExport: string
  filterJson: string
  dialogChooseWorkspace: string
  dialogChooseVault: string
  dialogChooseSyncFolder: string
  trayShow: string
  trayCapture: string
  traySettings: string
  trayQuit: string
  reminderTitle: string
  reminderBody: string
  errorAttachmentUnavailable: string
  errorInvalidImportMode: string
  errorInvalidImagePayload: string
  errorEmptyImage: string
  errorImageTooLarge: string
  errorInvalidImageType: string
  defaultImportedImageName: string
  exportFailed: string
  dialogSaveAttachment: string
  dialogChooseBackup: string
  backupUnavailable: string
  errorInvalidAttachment: string
  errorAttachmentMissing: string
  dialogPrintDocument: string
  organizeDocTitle: string
  organizeHighlights: string
  organizeTagSuggestions: string
  organizeReview: string
  organizeDoneTitle: string
  organizeDoneBody: string
  organizeFailedTitle: string
  organizeIdleBody: string
}

const zh: MainMessages = {
  windowTitle: '拾知 · 文档编辑',
  dialogImportFile: '选择要导入的文件',
  dialogImportArchive: '选择要导入的压缩包',
  dialogImportFolder: '选择要导入的文件夹',
  filterSupported: '支持的文档',
  filterAllFiles: '所有文件',
  filterArchives: '压缩包',
  filterImages: '图片',
  filterAttachments: '附件',
  dialogPickImages: '选择图片',
  dialogPickFiles: '选择附件',
  dialogSaveExport: '导出全部数据',
  filterJson: 'JSON 文件',
  dialogChooseWorkspace: '选择工作区目录',
  dialogChooseVault: '选择 Markdown 文件夹',
  dialogChooseSyncFolder: '选择同步文件夹',
  trayShow: '显示主窗口',
  trayCapture: '快速捕获',
  traySettings: '打开设置',
  trayQuit: '退出拾知',
  reminderTitle: '该记录今天了',
  reminderBody: '花几分钟写下今天发生的事。',
  errorAttachmentUnavailable: '附件存储不可用',
  errorInvalidImportMode: '导入模式无效',
  errorInvalidImagePayload: '图片载荷无效',
  errorEmptyImage: '图片数据为空',
  errorImageTooLarge: '图片过大',
  errorInvalidImageType: '图片类型无效',
  defaultImportedImageName: '导入的图片',
  exportFailed: '导出失败',
  dialogSaveAttachment: '保存附件',
  dialogChooseBackup: '选择备份文件',
  backupUnavailable: '备份服务不可用',
  errorInvalidAttachment: '附件地址无效',
  errorAttachmentMissing: '附件文件不存在',
  dialogPrintDocument: '导出为 PDF',
  organizeDocTitle: '自动整理',
  organizeHighlights: '今日要点',
  organizeTagSuggestions: '标签建议',
  organizeReview: '值得回顾',
  organizeDoneTitle: '整理完成',
  organizeDoneBody: '已生成「{title}」',
  organizeFailedTitle: '自动整理失败',
  organizeIdleBody: '今天还没有新的记录可以整理。',
}

const en: MainMessages = {
  windowTitle: 'Shizhi · Document editor',
  dialogImportFile: 'Choose files to import',
  dialogImportArchive: 'Choose an archive to import',
  dialogImportFolder: 'Choose a folder to import',
  filterSupported: 'Supported documents',
  filterAllFiles: 'All files',
  filterArchives: 'Archives',
  filterImages: 'Images',
  filterAttachments: 'Attachments',
  dialogPickImages: 'Choose images',
  dialogPickFiles: 'Choose files',
  dialogSaveExport: 'Export all data',
  filterJson: 'JSON file',
  dialogChooseWorkspace: 'Choose workspace folder',
  dialogChooseVault: 'Choose a Markdown folder',
  dialogChooseSyncFolder: 'Choose a sync folder',
  trayShow: 'Show main window',
  trayCapture: 'Quick capture',
  traySettings: 'Open settings',
  trayQuit: 'Quit Shizhi',
  reminderTitle: 'Time to write today',
  reminderBody: 'A few minutes is enough to capture the day.',
  errorAttachmentUnavailable: 'Attachment storage is unavailable',
  errorInvalidImportMode: 'Invalid import mode',
  errorInvalidImagePayload: 'Invalid image payload',
  errorEmptyImage: 'Image data is empty',
  errorImageTooLarge: 'Image is too large',
  errorInvalidImageType: 'Invalid image type',
  defaultImportedImageName: 'Imported image',
  exportFailed: 'Export failed',
  dialogSaveAttachment: 'Save attachment',
  dialogChooseBackup: 'Choose a backup file',
  backupUnavailable: 'Backup service is unavailable',
  errorInvalidAttachment: 'Invalid attachment URL',
  errorAttachmentMissing: 'Attachment file is missing',
  dialogPrintDocument: 'Export as PDF',
  organizeDocTitle: 'Auto organize',
  organizeHighlights: 'Highlights of today',
  organizeTagSuggestions: 'Tag suggestions',
  organizeReview: 'Worth revisiting',
  organizeDoneTitle: 'Organized',
  organizeDoneBody: 'Wrote "{title}"',
  organizeFailedTitle: 'Auto organize failed',
  organizeIdleBody: 'Nothing new today to organize.',
}

const dictionaries: Record<AppLocale, MainMessages> = { 'zh-CN': zh, 'en-US': en }

let activeLocale: AppLocale = 'zh-CN'

export function setMainLocale(next: AppLocale): void {
  activeLocale = next === 'en-US' ? 'en-US' : 'zh-CN'
}

export function mainLocale(): AppLocale {
  return activeLocale
}

export function tm(key: keyof MainMessages): string {
  return dictionaries[activeLocale][key]
}
