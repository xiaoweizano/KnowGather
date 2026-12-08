import { describe, expect, it } from 'vitest'
import { guessTitleFromContent, markdownToHtml, renderInline } from '../src/main/importers/textFormats'

describe('markdown to html', () => {
  it('converts headings and paragraphs', () => {
    const html = markdownToHtml('# 一级标题\n\n正文段落。\n\n## 二级标题')
    expect(html).toContain('<h1>一级标题</h1>')
    expect(html).toContain('<p>正文段落。</p>')
    expect(html).toContain('<h2>二级标题</h2>')
  })

  it('converts fenced code blocks without interpreting their contents', () => {
    const html = markdownToHtml('```js\nconst a = 1 < 2\n```')
    expect(html).toContain('<pre><code class="language-js">')
    expect(html).toContain('const a = 1 &lt; 2')
    // Markdown inside a code fence must stay literal.
    expect(html).not.toContain('<strong>')
  })

  it('converts indented code blocks without parsing their Markdown', () => {
    const html = markdownToHtml('    **literal** <tag>\\n\\n\\tconst value = 1')
    expect(html).toContain('<pre><code>**literal** &lt;tag&gt;</code></pre>')
    expect(html).toContain('<pre><code>const value = 1</code></pre>')
    expect(html).not.toContain('<strong>')
  })

  it('does not close a longer fenced code block with a shorter fence', () => {
    const markdown = '````ts\nconst value = 1\n```\nstill code\n````'
    const html = markdownToHtml(markdown)

    expect(html).toContain('<pre><code class="language-ts">const value = 1\n```\nstill code</code></pre>')
    expect(html).not.toContain('<p>still code</p>')
  })

  it('converts bullet, ordered and task lists', () => {
    const bullets = markdownToHtml('- 苹果\n- 香蕉')
    expect(bullets).toContain('<ul>')
    expect(bullets).toContain('<li><p>苹果</p></li>')

    const ordered = markdownToHtml('1. 第一步\n2. 第二步')
    expect(ordered).toContain('<ol>')

    const mixed = markdownToHtml('- 苹果\n1. 第二项\n2. 第三项')
    expect(mixed).toContain('<ul><li><p>苹果</p></li></ul>\n<ol><li><p>第二项</p></li><li><p>第三项</p></li></ol>')

    const mixedTasks = markdownToHtml('- [x] 已完成\n- 普通笔记\n- [ ] 待办')
    expect(mixedTasks).toContain('<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>已完成</p></li></ul>')
    expect(mixedTasks).toContain('<ul><li><p>普通笔记</p></li></ul>')
    expect(mixedTasks).toContain('<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>待办</p></li></ul>')

    const tasks = markdownToHtml('- [x] 已完成\n- [ ] 待办')
    expect(tasks).toContain('data-type="taskList"')
    expect(tasks).toContain('data-checked="true"')
    expect(tasks).toContain('data-checked="false"')
  })

  it('converts block quotes recursively', () => {
    const html = markdownToHtml('> 引用内容\n> 第二行')
    expect(html).toContain('<blockquote>')
    expect(html).toContain('引用内容')
  })

  it('converts tables with alignment', () => {
    const html = markdownToHtml('| 名称 | 数量 |\n| :--- | ---: |\n| 苹果 | 3 |')
    expect(html).toContain('<table>')
    expect(html).toContain('<th style="text-align: left">名称</th>')
    expect(html).toContain('<th style="text-align: right">数量</th>')
    expect(html).toContain('苹果')
    expect(html).toContain('>3<')
  })

  it('converts links and images', () => {
    const html = markdownToHtml('[示例](https://example.com) 和 ![图](https://example.com/a.png)')
    expect(html).toContain('<a href="https://example.com">示例</a>')
    expect(html).toContain('<img src="https://example.com/a.png" alt="图">')
  })

  it('escapes quotes in link and image attributes', () => {
    const html = markdownToHtml('[链接](https://example.com/\"onmouseover=\"alert) ![图片\" onerror=\"alert(1)](https://example.com/image.png)')

    expect(html).toContain('href="https://example.com/&quot;onmouseover=&quot;alert"')
    expect(html).toContain('alt="图片&quot; onerror=&quot;alert(1)"')
    expect(html).not.toContain('href="https://example.com/\" onmouseover=')
    expect(html).not.toContain('alt="图片\" onerror=')
  })

  it('converts horizontal rules', () => {
    expect(markdownToHtml('上文\n\n---\n\n下文')).toContain('<hr>')
  })

  it('escapes raw HTML so imports cannot inject markup', () => {
    const html = markdownToHtml('<script>alert(1)</script>')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })
})

describe('inline markdown', () => {
  it('converts emphasis, strikethrough and highlight', () => {
    expect(renderInline('**粗** *斜* ~~删除~~ ==高亮=='))
      .toBe('<strong>粗</strong> <em>斜</em> <s>删除</s> <mark>高亮</mark>')
  })

  it('keeps inline code literal', () => {
    expect(renderInline('`**not bold**`')).toBe('<code>**not bold**</code>')
  })

  it('supports multi-backtick delimiters around code containing backticks', () => {
    expect(renderInline('``value `with` ticks``')).toBe('<code>value `with` ticks</code>')
  })

  it('handles underscores inside words without breaking them', () => {
    expect(renderInline('snake_case_name')).toBe('snake_case_name')
  })
})

describe('title guessing', () => {
  it('uses the first non-empty line without heading markers', () => {
    expect(guessTitleFromContent('\n\n# 我的标题\n正文', 'fallback')).toBe('我的标题')
    expect(guessTitleFromContent('   ', 'fallback')).toBe('fallback')
  })

  it('truncates very long first lines', () => {
    const title = guessTitleFromContent('长'.repeat(200), 'fallback')
    expect(title.length).toBe(80)
  })
})
