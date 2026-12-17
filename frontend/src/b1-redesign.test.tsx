import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyBranding, resolveBranding } from '@/branding'
import { CommandPalette, type CommandPaletteItem } from '@/components/command-palette'
import { useAppStore } from '@/store'
import { applyPalette, buildAntdTheme, DARK_PALETTE, LIGHT_PALETTE } from '@/theme'

describe('Task150 B1 redesign primitives', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState({
      host: null,
      connection: null,
      session: null,
      bootstrap: null,
      themeMode: 'system',
      locale: 'zh_CN',
      portalCardSize: 'standard',
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  it('shares Task151-B paper, canvas and action colors between Ant Design and the workspace', () => {
    const root = document.createElement('div')
    for (const dark of [false, true]) {
      const palette = dark ? DARK_PALETTE : LIGHT_PALETTE
      const config = buildAntdTheme(dark)
      applyPalette(root, dark)
      expect(palette.actionPrimaryBg).toBe(dark ? '#1668dc' : '#1677ff')
      expect(config.token?.colorBgLayout).toBe(dark ? '#000000' : '#f4f4f4')
      expect(config.token?.colorBgContainer).toBe(dark ? '#0a0a0a' : '#ffffff')
      expect(config.components?.Button?.primaryColor).toBe('#ffffff')
      expect(root.style.getPropertyValue('--action-primary-bg')).toBe(config.token?.colorPrimary)
      expect(root.style.getPropertyValue('--surface-canvas')).toBe(config.token?.colorBgContainer)
      expect(root.style.getPropertyValue('--font-sans')).toBe(config.token?.fontFamily)
    }
  })

  it('uses Soha Connect as the default title and preserves organization branding', () => {
    const previous = document.title
    try {
      applyBranding({})
      expect(document.title).toBe('Soha Connect')
      expect(resolveBranding().sidebarTitle).toBe('Soha Connect')
      applyBranding({ appTitle: 'Acme Workspace' })
      expect(document.title).toBe('Acme Workspace')
    } finally {
      document.title = previous
    }
  })

  it('resolves Branding fields safely and drops unsafe image schemes', () => {
    const resolved = resolveBranding({
      appTitle: 'Acme Workspace',
      sidebarTitle: 'Acme',
      slogan: 'Fast internal tools',
      loginLogoUrl: 'https://cdn.acme.example/login.svg',
      expandedLogoUrl: 'javascript:alert(1)',
      collapsedLogoUrl: '/assets/mini.svg',
    })

    expect(resolved.appTitle).toBe('Acme Workspace')
    expect(resolved.sidebarTitle).toBe('Acme')
    expect(resolved.slogan).toBe('Fast internal tools')
    expect(resolved.loginLogoUrl).toBe('https://cdn.acme.example/login.svg')
    expect(resolved.expandedLogoUrl).toBeNull()
    expect(resolved.collapsedLogoUrl).toBe('/assets/mini.svg')
  })

  it('filters and executes commands via keyboard in CommandPalette', async () => {
    const onClose = vi.fn()
    const onSelectHome = vi.fn()
    const onSelectNetwork = vi.fn()
    const items: CommandPaletteItem[] = [
      { id: 'home', group: '前往页面', label: '首页', keywords: ['home'], onSelect: onSelectHome },
      { id: 'network', group: '前往页面', label: '网络', keywords: ['network'], onSelect: onSelectNetwork },
    ]

    await act(async () => {
      root.render(
        <CommandPalette
          emptyText="无结果"
          items={items}
          onClose={onClose}
          open
          placeholder="搜索页面..."
        />,
      )
    })

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog).not.toBeNull()
    await act(async () => {
      dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    await act(async () => {
      dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })

    expect(onClose).toHaveBeenCalledOnce()
    expect(onSelectNetwork).toHaveBeenCalledOnce()
    expect(onSelectHome).not.toHaveBeenCalled()
  })
})
