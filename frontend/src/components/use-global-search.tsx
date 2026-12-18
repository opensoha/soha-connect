import { useEffect, useMemo, useState } from 'react'
import { ConnectIcon } from '@/components/connect-icon'
import { useQuery } from '@tanstack/react-query'
import { getPortalBootstrap } from '@/api'
import {
  type CommandPaletteItem,
  type CommandScope,
  type CommandScopeTab,
} from '@/components/command-palette'
import { useText } from '@/i18n'
import { useSpaceText } from '@/i18n/space-i18n'
import { listSoftware } from '@/native/host'
import type { useSpacePeopleIndex } from '@/space/use-space-people-index'
import { useAppStore } from '@/store'

function useDebouncedSearchValue(raw: string, delayMs: number): string {
  const [value, setValue] = useState(raw)
  useEffect(() => {
    const timer = window.setTimeout(() => setValue(raw), delayMs)
    return () => window.clearTimeout(timer)
  }, [raw, delayMs])
  return value
}

function formatCompactSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  let val = bytes
  let unit = 0
  while (val >= 1024 && unit < units.length - 1) {
    val /= 1024
    unit += 1
  }
  return `${val >= 10 || unit === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[unit]}`
}

export function useGlobalSearch({
  open,
  activeScope,
  query,
  canAccessPortal,
  spacePeople,
  navigate,
  openSpaceMapInBrowser,
}: {
  open: boolean
  activeScope: CommandScope
  query: string
  canAccessPortal: boolean
  spacePeople: ReturnType<typeof useSpacePeopleIndex>
  navigate: (to: string) => void
  openSpaceMapInBrowser: () => void
}): {
  items: CommandPaletteItem[]
  scopes: CommandScopeTab[]
  loading: boolean
} {
  const text = useText()
  const spaceText = useSpaceText()
  const session = useAppStore((state) => state.session)
  const themeMode = useAppStore((state) => state.themeMode)
  const locale = useAppStore((state) => state.locale)
  const setThemeMode = useAppStore((state) => state.setThemeMode)
  const setLocale = useAppStore((state) => state.setLocale)

  const trimmed = query.trim()
  const debounced = useDebouncedSearchValue(trimmed, 180)
  const searchActive = debounced.length > 0

  const portalQuery = useQuery({
    queryKey: ['portal', 'bootstrap'],
    queryFn: getPortalBootstrap,
    enabled: open && canAccessPortal,
    staleTime: 60_000,
    retry: false,
  })

  const softwareQuery = useQuery({
    queryKey: ['software'],
    queryFn: () => listSoftware(session!.accessToken),
    enabled: open && Boolean(session) && (activeScope === 'software' || searchActive),
    staleTime: 60_000,
    retry: false,
  })

  const loading = Boolean(
    open &&
      (portalQuery.isFetching ||
        softwareQuery.isFetching ||
        spacePeople.isLoading),
  )

  const allItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = []
    const isAllDefaultView = activeScope === 'all' && !trimmed

    // 1. Apps
    if (canAccessPortal) {
      const portalApps = portalQuery.data?.applications || []
      portalApps.slice(0, isAllDefaultView ? 4 : portalApps.length).forEach((app) => {
        items.push({
          id: `portal-app-${app.id}`,
          scope: 'apps',
          group: text.searchScopeApps,
          label: app.name,
          subtitle: app.description || app.category || app.providerType,
          badge: app.favorite ? text.portalFavorites : text.portalApplications,
          keywords: [app.name, app.slug, app.category || '', app.providerType || '', ...(app.tags || [])],
          icon: <ConnectIcon name="layout-grid" />,
          onSelect: () => navigate(`/portal/applications/${encodeURIComponent(app.id)}`),
        })
      })
    }

    // 2. People & Seats (full cross-floor directory, no 24-person cap)
    if (canAccessPortal) {
      const matchedPeople = trimmed
        ? spacePeople.search(trimmed, 24)
        : spacePeople.entries.slice(0, isAllDefaultView ? 5 : 24)
      for (const entry of matchedPeople) {
        items.push({
          id: `space-person-${entry.userId}`,
          scope: 'people',
          group: text.searchScopePeople,
          label: entry.displayName,
          subtitle: `${entry.floorName} · ${entry.seatLabel}`,
          badge: entry.activity === 'active' ? spaceText.activityActive : undefined,
          keywords: [entry.displayName, entry.seatLabel, entry.floorName, entry.userId],
          icon: <ConnectIcon name="user" />,
          onSelect: () =>
            navigate(
              `/space?floorId=${encodeURIComponent(entry.floorId)}&seatId=${encodeURIComponent(entry.seatId)}`,
            ),
        })
      }
    }

    // 3. Software Store
    const packages = softwareQuery.data?.items || []
    packages.slice(0, isAllDefaultView ? 4 : packages.length).forEach((pkg) => {
      items.push({
        id: `software-pkg-${pkg.id}`,
        scope: 'software',
        group: text.searchScopeSoftware,
        label: pkg.name,
        subtitle: `${pkg.publisher} · v${pkg.version} · ${formatCompactSize(pkg.size)}`,
        badge: pkg.category || text.software,
        keywords: [pkg.name, pkg.publisher, pkg.category || '', pkg.description || '', pkg.version],
        icon: <ConnectIcon name="cloud-download" />,
        onSelect: () => navigate(`/software?highlight=${encodeURIComponent(pkg.id)}`),
      })
    })

    // 4. Commands & Quick Navigation
    items.push({
      id: 'nav-home',
      scope: 'commands',
      group: text.commandPaletteGroupNavigate,
      label: text.home,
      subtitle: text.portalApplications,
      keywords: ['home', 'portal', 'apps', '首页', '门户', '应用'],
      icon: <ConnectIcon name="home" />,
      onSelect: () => navigate('/home'),
    })
    if (canAccessPortal) {
      items.push(
        {
          id: 'nav-space',
          scope: 'commands',
          group: text.commandPaletteGroupNavigate,
          label: text.navSpace,
          subtitle: spaceText.subtitle,
          keywords: ['space', 'office', 'map', '办公区', '办公空间', '空间', '找人', '工位'],
          icon: <ConnectIcon name="map" />,
          onSelect: () => navigate('/space'),
        },
        {
          id: 'action-space-3d-browser',
          scope: 'commands',
          group: text.commandPaletteGroupActions,
          label: spaceText.open3DInBrowser,
          keywords: ['3d', 'space', 'floor', 'editor', '楼层'],
          icon: <ConnectIcon name="map" />,
          onSelect: openSpaceMapInBrowser,
        },
      )
    }

    const toggleToDark = themeMode === 'light'
    items.push(
      {
        id: 'nav-network',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.navNetwork,
        subtitle: `${text.networkWifi} · ${text.networkWired}`,
        keywords: ['network', 'wifi', 'wired', '网络', '有线'],
        icon: <ConnectIcon name="wifi" />,
        onSelect: () => navigate('/network'),
      },
      {
        id: 'nav-vpn',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.navVPN,
        subtitle: text.vpn,
        keywords: ['vpn', 'wireguard', '隧道'],
        icon: <ConnectIcon name="globe" />,
        onSelect: () => navigate('/vpn'),
      },
      {
        id: 'nav-proxy',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.navProxy,
        subtitle: text.networkProxyTab,
        keywords: ['proxy', 'mihomo', '代理', '规则'],
        icon: <ConnectIcon name="network" />,
        onSelect: () => navigate('/proxy'),
      },
      {
        id: 'nav-security',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.navSecurity,
        subtitle: text.securityTitle,
        keywords: ['security', 'usb', '安全', '终端合规'],
        icon: <ConnectIcon name="shield" />,
        onSelect: () => navigate('/security'),
      },
      {
        id: 'nav-software',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.software,
        keywords: ['software', 'install', 'store', '软件库', '软件', '商店'],
        icon: <ConnectIcon name="cloud-download" />,
        onSelect: () => navigate('/software'),
      },
      {
        id: 'nav-profile',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.searchOpenProfile,
        keywords: ['profile', 'account', 'mfa', 'totp', 'passkey', '个人资料', '账号安全', '认证'],
        icon: <ConnectIcon name="user" />,
        onSelect: () => navigate('/profile'),
      },
      {
        id: 'nav-settings',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.searchOpenSettings,
        keywords: ['settings', 'preferences', '设置'],
        icon: <ConnectIcon name="settings" />,
        onSelect: () => navigate('/settings'),
      },
      {
        id: 'action-network-doctor',
        scope: 'commands',
        group: text.commandPaletteGroupActions,
        label: text.searchOpenDoctor,
        keywords: ['doctor', 'diagnostic', '体检', '诊断'],
        icon: <ConnectIcon name="activity" />,
        onSelect: () => navigate('/settings?doctor=1'),
      },
      {
        id: 'action-switch-server',
        scope: 'commands',
        group: text.commandPaletteGroupActions,
        label: text.changeServer,
        keywords: ['server', 'switch', '切服', '服务器'],
        icon: <ConnectIcon name="arrow-left-right" />,
        onSelect: () => navigate('/settings'),
      },
      {
        id: 'appearance-toggle-theme',
        scope: 'commands',
        group: text.commandPaletteGroupAppearance,
        label: text.searchToggleTheme,
        keywords: ['theme', 'dark', 'light', '主题', '深色', '浅色'],
        icon: toggleToDark ? <ConnectIcon name="moon" /> : <ConnectIcon name="sun" />,
        onSelect: () => setThemeMode(toggleToDark ? 'dark' : 'light'),
      },
      {
        id: 'appearance-light',
        scope: 'commands',
        group: text.commandPaletteGroupAppearance,
        label: text.commandSwitchThemeLight,
        keywords: ['light', 'theme', '浅色'],
        icon: <ConnectIcon name="sun" />,
        onSelect: () => setThemeMode('light'),
      },
      {
        id: 'appearance-dark',
        scope: 'commands',
        group: text.commandPaletteGroupAppearance,
        label: text.commandSwitchThemeDark,
        keywords: ['dark', 'theme', '深色'],
        icon: <ConnectIcon name="moon" />,
        onSelect: () => setThemeMode('dark'),
      },
      {
        id: 'appearance-system',
        scope: 'commands',
        group: text.commandPaletteGroupAppearance,
        label: text.commandSwitchThemeSystem,
        keywords: ['system', 'theme', '跟随系统'],
        icon: <ConnectIcon name="desktop" />,
        onSelect: () => setThemeMode('system'),
      },
      {
        id: 'appearance-locale',
        scope: 'commands',
        group: text.commandPaletteGroupAppearance,
        label: text.commandToggleLocale,
        keywords: ['language', 'locale', 'english', '中文', '语言'],
        icon: <ConnectIcon name="languages" />,
        onSelect: () => setLocale(locale === 'en_US' ? 'zh_CN' : 'en_US'),
      },
    )

    return items
  }, [
    activeScope,
    canAccessPortal,
    locale,
    navigate,
    openSpaceMapInBrowser,
    portalQuery.data?.applications,
    setLocale,
    setThemeMode,
    softwareQuery.data?.items,
    spacePeople,
    spaceText.activityActive,
    spaceText.open3DInBrowser,
    spaceText.subtitle,
    text,
    themeMode,
    trimmed,
  ])

  const scopes = useMemo<CommandScopeTab[]>(() => {
    const counts: Partial<Record<Exclude<CommandScope, 'all'>, number>> = {}
    const normalized = trimmed.toLowerCase()
    for (const item of allItems) {
      if (!item.scope) continue
      if (normalized) {
        const hay = [item.label, item.subtitle ?? '', item.badge ?? '', ...(item.keywords ?? [])]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(normalized)) continue
      }
      counts[item.scope] = (counts[item.scope] || 0) + 1
    }
    const tabs: CommandScopeTab[] = [{ id: 'all', label: text.searchScopeAll }]
    if (canAccessPortal) {
      tabs.push({ id: 'apps', label: text.searchScopeApps, count: counts.apps })
      tabs.push({ id: 'people', label: text.searchScopePeople, count: counts.people })
    }
    tabs.push({ id: 'software', label: text.searchScopeSoftware, count: counts.software })
    tabs.push({ id: 'commands', label: text.searchScopeCommands, count: counts.commands })
    return tabs
  }, [allItems, canAccessPortal, text, trimmed])

  return { items: allItems, scopes, loading }
}
