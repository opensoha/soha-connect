import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssistantMarkdown, isSafeMarkdownLink } from '@/assistant/assistant-markdown'
import { useAppStore } from '@/store'

const mockOpenBrowserURL = vi.fn().mockResolvedValue(undefined)
vi.mock('@/native/host', () => ({
  openBrowserURL: (url: string) => mockOpenBrowserURL(url),
}))

describe('CSP-safe AssistantMarkdown', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState({ locale: 'zh_CN' })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  it('validates allowed link protocols strictly', () => {
    expect(isSafeMarkdownLink('https://soha.example.com/docs')).toBe(true)
    expect(isSafeMarkdownLink('http://localhost:8080')).toBe(true)
    expect(isSafeMarkdownLink('mailto:ops@example.com')).toBe(true)
    expect(isSafeMarkdownLink('javascript:alert(1)')).toBe(false)
    expect(isSafeMarkdownLink('data:text/html,<script>alert(1)</script>')).toBe(false)
  })

  it('renders headings, lists, GFM tables, and highlighted fenced code blocks with copy', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    const markdown = [
      '# 发布检查单',
      '',
      '- [x] 核对配置',
      '- [ ] 通知研发',
      '',
      '| 服务 | 延迟 |',
      '| --- | --- |',
      '| api | 12ms |',
      '',
      '```ts',
      'const ready = true // check',
      '```',
      '',
      '详见 [文档](https://soha.example.com/guide) 和 **重要提示**。',
    ].join('\n')

    await act(async () => {
      root.render(<AssistantMarkdown content={markdown} />)
    })

    expect(container.querySelector('.md-h1')?.textContent).toBe('发布检查单')
    expect(container.querySelectorAll('.md-task-check').length).toBe(2)
    expect(container.querySelector('.md-table th')?.textContent).toBe('服务')
    expect(container.querySelector('.md-table td')?.textContent).toBe('api')
    expect(container.querySelector('.md-code-lang')?.textContent).toBe('ts')
    expect(container.querySelector('.md-tok-keyword')?.textContent).toBe('const')
    expect(container.querySelector('.md-tok-comment')?.textContent).toContain('// check')

    const copyBtn = container.querySelector<HTMLButtonElement>('.md-code-copy')
    expect(copyBtn).not.toBeNull()
    await act(async () => copyBtn?.click())
    expect(writeText).toHaveBeenCalledWith('const ready = true // check')

    const link = container.querySelector<HTMLButtonElement>('button.md-link')
    expect(link?.getAttribute('data-href')).toBe('https://soha.example.com/guide')
    await act(async () => link?.click())
    expect(mockOpenBrowserURL).toHaveBeenCalledWith('https://soha.example.com/guide')
  })

  it('neutralizes raw HTML tags and unsafe link schemes without executing scripts', async () => {
    const hostile =
      '<script>window.__xss=1</script> [click](javascript:alert(1)) <img src=x onerror=alert(1)>'

    await act(async () => {
      root.render(<AssistantMarkdown content={hostile} />)
    })

    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
    expect(container.querySelector('button.md-link')).toBeNull()
    expect(container.textContent).toContain('click')
    expect(container.textContent).toContain('<script>')
  })

  it('renders unclosed fenced code blocks cleanly during active SSE streaming', async () => {
    const partialStream = '正在输出：\n```go\nfunc main() {\n  return'

    await act(async () => {
      root.render(<AssistantMarkdown content={partialStream} />)
    })

    expect(container.querySelector('.md-code-lang')?.textContent).toBe('go')
    expect(container.querySelector('.md-code-pre')?.textContent).toContain('func main()')
  })
})
