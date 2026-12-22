import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { expandEmojiShortcodes, MarkdownContent, markdownToPlainText } from './markdown-content'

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
})
