import { describe, expect, it } from 'vitest'
import {
  documentContextPrompt,
  validateAiChatRequest,
  MAX_AI_CONTEXT_CHARS,
} from '../src/shared/ai'
import { needsApproval } from '../src/shared/aiTools'
import { buildSystemPrompt, withDocumentContext } from '../src/shared/systemPrompt'
import { renderAssistantMarkdown } from '../src/renderer/src/app/assistantMarkdown'

describe('chat request document context', () => {
  it('carries an optional context block beside the messages', () => {
    const request = validateAiChatRequest({
      requestId: 'r1',
      messages: [{ role: 'user', blocks: [{ type: 'text', text: '润色一下' }] }],
      context: { kind: 'document', title: '草稿', markdown: '正文' },
    })
    expect(request.context).toEqual({ kind: 'document', title: '草稿', markdown: '正文' })
  })

  it('rejects a malformed context and trims an oversized one', () => {
    expect(() => validateAiChatRequest({
      requestId: 'r2',
      messages: [{ role: 'user', blocks: [{ type: 'text', text: 'x' }] }],
      context: { kind: 'note', title: 'a', markdown: 'b' },
    })).toThrow()
    const trimmed = validateAiChatRequest({
      requestId: 'r3',
      messages: [{ role: 'user', blocks: [{ type: 'text', text: 'x' }] }],
      context: { kind: 'journal', title: 'a', markdown: 'x'.repeat(MAX_AI_CONTEXT_CHARS + 100) },
    })
    expect(trimmed.context?.markdown.length).toBe(MAX_AI_CONTEXT_CHARS)
  })

  it('leaves the context out entirely when absent', () => {
    const request = validateAiChatRequest({
      requestId: 'r4',
      messages: [{ role: 'user', blocks: [{ type: 'text', text: 'x' }] }],
    })
    expect('context' in request).toBe(false)
  })

  it('renders the context after the standing prompt, not inside it', () => {
    const base = buildSystemPrompt({
      now: new Date('2026-11-28T10:00:00'),
      locale: 'zh-CN',
      workspaceRoot: '',
      platform: 'win32',
      toolNames: [],
      userPrompt: '',
    })
    const combined = withDocumentContext(base, { kind: 'document', title: '草稿', markdown: '正文内容' })
    expect(combined.startsWith(base)).toBe(true)
    expect(combined).toContain('当前文档')
    expect(combined).toContain('正文内容')
    expect(withDocumentContext(base, null)).toBe(base)
    expect(documentContextPrompt({ kind: 'journal', title: '今日', markdown: '' })).toBe('')
  })
})

describe('automation approval semantics', () => {
  it('keeps destructive commands behind an approval in every mode', () => {
    expect(needsApproval('auto', 'execute', true)).toBe(true)
    expect(needsApproval('dangerous', 'execute', true)).toBe(true)
    expect(needsApproval('always', 'read', false)).toBe(true)
  })

  it('lets reads through in the looser modes', () => {
    expect(needsApproval('auto', 'read')).toBe(false)
    expect(needsApproval('dangerous', 'read')).toBe(false)
  })

  it('still asks for writes in the dangerous mode', () => {
    expect(needsApproval('dangerous', 'write')).toBe(true)
    expect(needsApproval('auto', 'write')).toBe(false)
  })
})

describe('assistant markdown rendering', () => {
  it('renders headings, lists, code, tables and inline marks', () => {
    const html = renderAssistantMarkdown([
      '## 计划',
      '',
      '- 第一条',
      '',
      '```ts',
      'const a = 1',
      '```',
      '',
      '| 列 | 值 |',
      '| --- | --- |',
      '| a | **粗体** |',
      '',
      '一个 [链接](https://example.com) 与 `代码`。',
    ].join('\n'))
    expect(html).toContain('<h2>计划</h2>')
    expect(html).toContain('<li>第一条</li>')
    expect(html).toContain('const a = 1')
    expect(html).toContain('<table>')
    expect(html).toContain('<strong>粗体</strong>')
    expect(html).toContain('<a href="https://example.com"')
    expect(html).toContain('<code>代码</code>')
  })

  it('shows raw HTML as text rather than executing it', () => {
    const html = renderAssistantMarkdown('<img src=x onerror="alert(1)"> hello')
    // The whole tag is escaped, so it renders as literal text and no element
    // carrying an event handler ever reaches the DOM.
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
    expect(html).toContain('&gt; hello')
  })

  it('leaves an empty reply empty', () => {
    expect(renderAssistantMarkdown('   ')).toBe('')
  })
})
