import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  expandEmojiShortcodes,
  MarkdownContent,
  markdownToPlainText,
  parseSafeHttpsImageUrl,
  parseSafeHttpUrl,
} from './markdown-content'

Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, writable: true })

describe('MarkdownContent (Soha Connect)', () => {
  beforeAll(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  })

  afterEach(() => {
    document.body.replaceChildren()
  })

  it('renders rich markdown, emoji shortcodes, and routes safe links through onOpenUrl', async () => {
    const onOpenUrl = vi.fn()
    const sample = [
      '### :tada: 更新公告',
      '',
      '支持 **加粗**、`inline` 与 :rocket: 表情。',
      '',
      '- [x] 完成检查',
      '- [ ] 确认结果',
      '',
      '[打开文档](https://docs.example.com) · [跳过](javascript:alert(1))',
    ].join('\n')

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(<MarkdownContent content={sample} onOpenUrl={onOpenUrl} />)
    })

    expect(container.querySelector('h5')?.textContent).toBe('🎉 更新公告')
    expect(container.querySelector('strong')?.textContent).toBe('加粗')
    expect(container.querySelector('code.connect-markdown-code')?.textContent).toBe('inline')
    expect(container.textContent).toContain('🚀')

    const checkboxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    expect(checkboxes).toHaveLength(2)
    expect(checkboxes[0].checked).toBe(true)
    expect(checkboxes[1].checked).toBe(false)

    const linkBtn = container.querySelector<HTMLButtonElement>('button.connect-markdown-link')
    expect(linkBtn).not.toBeNull()
    await act(async () => {
      linkBtn?.click()
    })
    expect(onOpenUrl).toHaveBeenCalledWith('https://docs.example.com/')
    expect(container.querySelector('[data-href^="javascript:"]')).toBeNull()

    await act(async () => root.unmount())
  })

  it('flattens markdown and expands emoji for popover summaries', () => {
    expect(expandEmojiShortcodes('Hi :bell:')).toBe('Hi 🔔')
    expect(markdownToPlainText('### :memo: **计划**\n- [x] 已完成')).toBe('📝 计划 ☑ 已完成')
  })

  it('rejects unsafe link and image URLs and sets no-referrer on external https images', async () => {
    expect(parseSafeHttpUrl('javascript:alert(1)')).toBeUndefined()
    expect(parseSafeHttpUrl('data:text/html,hi')).toBeUndefined()
    expect(parseSafeHttpUrl('file:///etc/passwd')).toBeUndefined()
    expect(parseSafeHttpUrl('https://user:pass@example.com/path')).toBeUndefined()
    expect(parseSafeHttpUrl(`https://example.com/${'a'.repeat(4096)}`)).toBeUndefined()

    expect(parseSafeHttpsImageUrl('http://cdn.example.com/a.png')).toBeUndefined()
    expect(parseSafeHttpsImageUrl('https://localhost/a.png')).toBeUndefined()
    expect(parseSafeHttpsImageUrl('https://127.0.0.1:8080/a.png')).toBeUndefined()
    expect(parseSafeHttpsImageUrl('https://wails.localhost/a.png')).toBeUndefined()
    expect(parseSafeHttpsImageUrl('https://user:pass@cdn.example.com/a.png')).toBeUndefined()
    expect(parseSafeHttpsImageUrl('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png')

    const sample = [
      '![safe](https://cdn.example.com/ok.png)',
      '![http](http://cdn.example.com/no.png)',
      '![local](https://wails.localhost/no.png)',
    ].join('\n\n')

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(<MarkdownContent content={sample} />)
    })

    const imgs = container.querySelectorAll('img')
    expect(imgs).toHaveLength(1)
    expect(imgs[0].getAttribute('src')).toBe('https://cdn.example.com/ok.png')
    expect(imgs[0].getAttribute('referrerpolicy')).toBe('no-referrer')

    await act(async () => root.unmount())
  })
})
