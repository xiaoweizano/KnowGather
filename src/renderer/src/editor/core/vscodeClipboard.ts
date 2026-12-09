const MAX_VSCODE_CLIPBOARD_METADATA_LENGTH = 4_096
const SAFE_LANGUAGE_ID = /^[a-zA-Z0-9_.+-]{1,64}$/

export interface VscodeCodeClipboard {
  text: string
  language: string | null
}

/**
 * VS Code places optional language metadata beside plain text. Clipboard data
 * is untrusted: malformed JSON must never interrupt an ordinary paste.
 */
export function readVscodeCodeClipboard(
  clipboard: Pick<DataTransfer, 'getData'> | null,
): VscodeCodeClipboard | null {
  if (!clipboard) return null

  const text = clipboard.getData('text/plain')
  const metadata = clipboard.getData('vscode-editor-data')
  if (!text || !metadata) return null

  let language: string | null = null
  if (metadata.length <= MAX_VSCODE_CLIPBOARD_METADATA_LENGTH) {
    try {
      const parsed: unknown = JSON.parse(metadata)
      if (parsed && typeof parsed === 'object' && 'mode' in parsed) {
        const mode = (parsed as { mode?: unknown }).mode
        if (typeof mode === 'string' && SAFE_LANGUAGE_ID.test(mode)) {
          language = mode
        }
      }
    } catch {
      // Keep the pasted source as a code block even when metadata is corrupt.
    }
  }

  return {
    text: text.replace(/\r\n?/g, '\n'),
    language,
  }
}
