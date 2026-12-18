import type { Branding } from '@/types'

export interface ResolvedBranding {
  appTitle: string
  sidebarTitle: string
  slogan: string
  loginLogoUrl: string | null
  expandedLogoUrl: string | null
  collapsedLogoUrl: string | null
  faviconUrl: string | null
}

export function applyBranding(branding: Branding) {
  document.title = branding.appTitle?.trim() || 'Soha Connect'
  if (!branding.faviconUrl || !isSafeImageURL(branding.faviconUrl)) return
  let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!icon) {
    icon = document.createElement('link')
    icon.rel = 'icon'
    document.head.appendChild(icon)
  }
  icon.href = branding.faviconUrl
}

export function resolveBranding(
  branding?: Branding | null,
  fallbackName = 'Soha Connect',
): ResolvedBranding {
  const appTitle = branding?.appTitle?.trim() || fallbackName
  const sidebarTitle = branding?.sidebarTitle?.trim() || appTitle
  const slogan = branding?.slogan?.trim() || ''
  return {
    appTitle,
    sidebarTitle,
    slogan,
    loginLogoUrl: safeImageOrNull(branding?.loginLogoUrl),
    expandedLogoUrl: safeImageOrNull(branding?.expandedLogoUrl),
    collapsedLogoUrl: safeImageOrNull(branding?.collapsedLogoUrl),
    faviconUrl: safeImageOrNull(branding?.faviconUrl),
  }
}

function safeImageOrNull(raw?: string | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  return trimmed && isSafeImageURL(trimmed) ? trimmed : null
}

export function isSafeImageURL(raw: string): boolean {
  try {
    const value = new URL(raw, window.location.origin)
    return value.origin === window.location.origin || value.protocol === 'https:'
  } catch {
    return false
  }
}
