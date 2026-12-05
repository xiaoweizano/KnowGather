/**
 * A small syntax highlighter for the code block node view.
 *
 * The app cannot take a third-party highlighter (no new dependencies), so this
 * covers the languages a personal knowledge base actually contains — JS/TS,
 * JSON, Python, shell, SQL, markup and CSS — with a single tokenizer. It is
 * purely decorative: unknown languages render as plain text, and the rules are
 * conservative so a missed keyword never mangles the code.
 */

export interface HighlightToken {
  text: string
  kind: 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'function' | 'operator' | 'tag' | 'attr' | 'property' | 'builtin'
}

const KEYWORDS: Record<string, string[]> = {
  javascript: ['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'new', 'class', 'extends', 'super', 'import', 'export', 'from', 'default', 'try', 'catch', 'finally', 'throw', 'await', 'async', 'yield', 'typeof', 'instanceof', 'in', 'of', 'this', 'null', 'undefined', 'true', 'false', 'delete', 'void', 'static', 'get', 'set'],
  typescript: ['interface', 'type', 'enum', 'implements', 'public', 'private', 'protected', 'readonly', 'abstract', 'declare', 'namespace', 'as', 'satisfies', 'keyof', 'infer', 'is', 'never', 'unknown', 'any', 'string', 'number', 'boolean'],
  python: ['def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'break', 'continue', 'import', 'from', 'as', 'try', 'except', 'finally', 'raise', 'with', 'lambda', 'yield', 'async', 'await', 'pass', 'global', 'nonlocal', 'assert', 'del', 'in', 'is', 'not', 'and', 'or', 'None', 'True', 'False', 'self'],
  bash: ['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'function', 'return', 'export', 'local', 'echo', 'cd', 'set', 'unset', 'source', 'exit', 'in'],
  shell: ['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'function', 'return', 'export', 'local', 'echo', 'cd', 'set', 'unset', 'source', 'exit', 'in'],
  sql: ['select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set', 'delete', 'create', 'table', 'drop', 'alter', 'join', 'left', 'right', 'inner', 'outer', 'on', 'group', 'by', 'order', 'having', 'limit', 'offset', 'as', 'and', 'or', 'not', 'null', 'distinct', 'union', 'all', 'case', 'when', 'then', 'end'],
  json: ['true', 'false', 'null'],
  css: ['important', 'media', 'supports', 'import', 'keyframes', 'from', 'to'],
  html: [],
  xml: [],
  markup: [],
}

const ALIASES: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  sh: 'bash',
  zsh: 'bash',
  console: 'bash',
  shell: 'bash',
  ps1: 'bash',
  postgres: 'sql',
  postgresql: 'sql',
  mysql: 'sql',
  sqlite: 'sql',
  json5: 'json',
  jsonc: 'json',
  scss: 'css',
  less: 'css',
  htm: 'html',
  vue: 'html',
  svg: 'xml',
  markdown: 'markup',
  md: 'markup',
}

export function normalizeLanguage(language: string): string {
  const value = language.trim().toLowerCase()
  return ALIASES[value] ?? value
}

/** Tokenizes `code`; an unknown language yields one plain token. */
export function highlight(code: string, language: string): HighlightToken[] {
  const normalized = normalizeLanguage(language)
  if (normalized === 'html' || normalized === 'xml') return tokenizeMarkup(code)
  if (normalized === 'css') return tokenizeCss(code)
  const keywords = new Set([...(KEYWORDS[normalized] ?? []), ...(KEYWORDS.javascript ?? [])])
  if (!KEYWORDS[normalized]) return [{ text: code, kind: 'plain' }]

  const tokens: HighlightToken[] = []
  let index = 0
  const push = (text: string, kind: HighlightToken['kind']): void => {
    if (!text) return
    const last = tokens[tokens.length - 1]
    if (last && last.kind === kind) last.text += text
    else tokens.push({ text, kind })
  }

  const commentStarts = normalized === 'python' ? '#'
    : normalized === 'sql' ? '--'
      : normalized === 'bash' ? '#'
        : '//'
  const blockComment = normalized === 'python' || normalized === 'bash' || normalized === 'sql'

  while (index < code.length) {
    const char = code[index]!
    const rest = code.slice(index)

    if (!blockComment && rest.startsWith('/*')) {
      const end = code.indexOf('*/', index + 2)
      const stop = end < 0 ? code.length : end + 2
      push(code.slice(index, stop), 'comment')
      index = stop
      continue
    }
    if (rest.startsWith(commentStarts) && char === commentStarts[0]) {
      const end = code.indexOf('\n', index)
      const stop = end < 0 ? code.length : end
      push(code.slice(index, stop), 'comment')
      index = stop
      continue
    }

    if (char === '"' || char === "'" || char === '`') {
      let stop = index + 1
      while (stop < code.length) {
        if (code[stop] === '\\') {
          stop += 2
          continue
        }
        if (code[stop] === char) {
          stop += 1
          break
        }
        if (char !== '`' && code[stop] === '\n') break
        stop += 1
      }
      push(code.slice(index, stop), 'string')
      index = stop
      continue
    }

    if (/[0-9]/.test(char) && (index === 0 || !/[A-Za-z_$]/.test(code[index - 1]!))) {
      const match = /^(?:0x[0-9a-f]+|0b[01]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)/i.exec(rest)
      if (match) {
        push(match[0], 'number')
        index += match[0].length
        continue
      }
    }

    if (/[A-Za-z_$]/.test(char)) {
      const match = /^[A-Za-z_$][\w$]*/.exec(rest)!
      const word = match[0]
      const next = code.slice(index + word.length).match(/^\s*\(/)
      if (keywords.has(word)) push(word, 'keyword')
      else if (next) push(word, 'function')
      else push(word, 'plain')
      index += word.length
      continue
    }

    if (/[=+\-*/%<>!&|^~?:]/.test(char)) {
      const match = /^[=+\-*/%<>!&|^~?:]+/.exec(rest)!
      push(match[0], 'operator')
      index += match[0].length
      continue
    }

    push(char, 'plain')
    index += 1
  }
  return tokens
}

function tokenizeMarkup(code: string): HighlightToken[] {
  const tokens: HighlightToken[] = []
  let index = 0
  while (index < code.length) {
    if (code.startsWith('<!--', index)) {
      const end = code.indexOf('-->', index)
      const stop = end < 0 ? code.length : end + 3
      tokens.push({ text: code.slice(index, stop), kind: 'comment' })
      index = stop
      continue
    }
    const open = code.indexOf('<', index)
    if (open < 0) {
      tokens.push({ text: code.slice(index), kind: 'plain' })
      break
    }
    if (open > index) tokens.push({ text: code.slice(index, open), kind: 'plain' })
    const close = code.indexOf('>', open)
    const stop = close < 0 ? code.length : close + 1
    const tagText = code.slice(open, stop)
    // Split the tag into name and attributes so both can be coloured.
    const match = /^(<\/?)([\w:-]+)([\s\S]*?)(\/?>)$/.exec(tagText)
    if (match) {
      tokens.push({ text: match[1]!, kind: 'operator' })
      tokens.push({ text: match[2]!, kind: 'tag' })
      const attributes = match[3] ?? ''
      // Walk the attribute text and emit the gaps verbatim: dropping the
      // whitespace between attributes would change the code being displayed.
      let cursor = 0
      for (const attribute of attributes.matchAll(/([\w:-]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)?/g)) {
        const start = attribute.index ?? 0
        if (start > cursor) tokens.push({ text: attributes.slice(cursor, start), kind: 'plain' })
        tokens.push({ text: attribute[1]!, kind: 'attr' })
        if (attribute[2]) tokens.push({ text: attribute[2], kind: 'operator' })
        if (attribute[3]) tokens.push({ text: attribute[3], kind: 'string' })
        cursor = start + attribute[0].length
      }
      if (cursor < attributes.length) tokens.push({ text: attributes.slice(cursor), kind: 'plain' })
      tokens.push({ text: match[4]!, kind: 'operator' })
    } else {
      tokens.push({ text: tagText, kind: 'tag' })
    }
    index = stop
  }
  return tokens
}

function tokenizeCss(code: string): HighlightToken[] {
  const tokens: HighlightToken[] = []
  let index = 0
  let inBlock = false
  while (index < code.length) {
    if (code.startsWith('/*', index)) {
      const end = code.indexOf('*/', index + 2)
      const stop = end < 0 ? code.length : end + 2
      tokens.push({ text: code.slice(index, stop), kind: 'comment' })
      index = stop
      continue
    }
    const char = code[index]!
    if (char === '{') {
      inBlock = true
      tokens.push({ text: char, kind: 'operator' })
      index += 1
      continue
    }
    if (char === '}') {
      inBlock = false
      tokens.push({ text: char, kind: 'operator' })
      index += 1
      continue
    }
    if (char === '"' || char === "'") {
      let stop = index + 1
      while (stop < code.length) {
        if (code[stop] === '\\') {
          stop = Math.min(code.length, stop + 2)
          continue
        }
        if (code[stop] === char) {
          stop += 1
          break
        }
        stop += 1
      }
      tokens.push({ text: code.slice(index, stop), kind: 'string' })
      index = stop
      continue
    }
    if (inBlock && /[A-Za-z-]/.test(char)) {
      const match = /^[A-Za-z-][\w-]*/.exec(code.slice(index))!
      tokens.push({ text: match[0], kind: 'property' })
      index += match[0].length
      continue
    }
    if (/[A-Za-z.#:]/.test(char)) {
      const match = /^[#.@:][\w-]*|^[A-Za-z][\w-]*/.exec(code.slice(index))!
      tokens.push({ text: match[0], kind: 'tag' })
      index += match[0].length
      continue
    }
    tokens.push({ text: char, kind: 'plain' })
    index += 1
  }
  return tokens
}
