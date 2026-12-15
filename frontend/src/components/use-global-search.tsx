import { useEffect, useMemo, useState } from 'react'
import {
  ApiOutlined,
  AppstoreOutlined,
  CloudDownloadOutlined,
  CompassOutlined,
  DesktopOutlined,
  GlobalOutlined,
  HomeOutlined,
  InboxOutlined,
  MedicineBoxOutlined,
  MessageOutlined,
  MoonOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  SunOutlined,
  SwapOutlined,
  TranslationOutlined,
  UserOutlined,
  WifiOutlined,
} from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import {
  getPortalBootstrap,
  getPortalColleagueApps,
  listPortalInboxItems,
} from '@/api'
import { assistantApi } from '@/assistant-api'
import {
  type CommandPaletteItem,
  type CommandScope,
  type CommandScopeTab,
} from '@/components/command-palette'
import { useText } from '@/i18n'
import { useSpaceText } from '@/i18n/space-i18n'
import { listSoftware, showCompanionWindow } from '@/native/host'
import { myAppsApi } from '@/portal/my-apps-api'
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
  canChat,
  heyaEnabled,
  spacePeople,
  navigate,
  openSpaceMapInBrowser,
}: {
  open: boolean
  activeScope: CommandScope
  query: string
  canAccessPortal: boolean
  canChat: boolean
  heyaEnabled: boolean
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

  const colleagueQuery = useQuery({
    queryKey: ['global-search', 'colleague-apps', debounced],
    queryFn: () => getPortalColleagueApps({ query: debounced || undefined, limit: 10 }),
    enabled: open && canAccessPortal && (activeScope === 'apps' || searchActive),
    staleTime: 30_000,
    retry: false,
  })

  const myAppsQuery = useQuery({
    queryKey: ['global-search', 'my-apps', debounced],
    queryFn: () => myAppsApi.listMyApps({ query: debounced || undefined, limit: 10 }),
    enabled: open && canAccessPortal && (activeScope === 'apps' || searchActive),
    staleTime: 30_000,
    retry: false,
  })

  const inboxQuery = useQuery({
    queryKey: ['global-search', 'inbox', debounced],
    queryFn: () =>
      listPortalInboxItems({ view: 'all', query: debounced || undefined, limit: 10 }),
    enabled: open && canAccessPortal && (activeScope === 'inbox' || searchActive),
    staleTime: 15_000,
    retry: false,
  })

  const softwareQuery = useQuery({
    queryKey: ['software'],
    queryFn: () => listSoftware(session!.accessToken),
    enabled: open && Boolean(session) && (activeScope === 'software' || searchActive),
    staleTime: 60_000,
    retry: false,
  })

  const chatSessionsQuery = useQuery({
    queryKey: ['global-search', 'chat-sessions'],
    queryFn: assistantApi.chatSessions,
    enabled: open && canChat && (activeScope === 'chat' || searchActive),
    staleTime: 30_000,
    retry: false,
  })

  const heyaSessionsQuery = useQuery({
    queryKey: ['global-search', 'heya-sessions'],
    queryFn: assistantApi.sessions,
    enabled: open && heyaEnabled && (activeScope === 'chat' || searchActive),
    staleTime: 30_000,
    retry: false,
  })

  const loading = Boolean(
    open &&
      (portalQuery.isFetching ||
        colleagueQuery.isFetching ||
        myAppsQuery.isFetching ||
        inboxQuery.isFetching ||
        softwareQuery.isFetching ||
        chatSessionsQuery.isFetching ||
        heyaSessionsQuery.isFetching ||
        spacePeople.isLoading),
  )

  const allItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = []
    const isAllDefaultView = activeScope === 'all' && !trimmed
    const cap = (listCount: number) => (isAllDefaultView ? Math.min(listCount, 4) : listCount)

    // 1. Apps & Works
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
          icon: <AppstoreOutlined />,
          onSelect: () => navigate(`/portal/applications/${encodeURIComponent(app.id)}`),
        })
      })

      const colleagueApps = colleagueQuery.data?.items || []
      colleagueApps.slice(0, cap(colleagueApps.length)).forEach((item) => {
        items.push({
          id: `colleague-work-${item.id}`,
          scope: 'apps',
          group: text.portalColleagueWorks,
          label: item.name,
          subtitle: `${item.author?.displayName || ''}${item.description ? ` · ${item.description}` : ''}`.replace(/^ · /, ''),
          badge: text.portalColleagueWorks,
          keywords: [item.name, item.author?.displayName || '', item.description || '', item.dnsLabel],
          icon: <AppstoreOutlined />,
          onSelect: () => navigate(`/home?tab=colleague_works&q=${encodeURIComponent(item.name)}`),
        })
      })

      const myApps = myAppsQuery.data?.items || []
      myApps.slice(0, cap(myApps.length)).forEach((app) => {
        items.push({
          id: `my-app-${app.id}`,
          scope: 'apps',
          group: text.portalMyApps,
          label: app.name,
          subtitle: app.description || app.url || app.status,
          badge: text.portalMyApps,
          keywords: [app.name, app.description || '', app.status],
          icon: <AppstoreOutlined />,
          onSelect: () => navigate(`/home?tab=my_apps&q=${encodeURIComponent(app.name)}`),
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
          icon: <UserOutlined />,
          secondaryAction: heyaEnabled
            ? {
                label: text.searchAskAssistant,
                icon: <RobotOutlined />,
                onSelect: () =>
                  navigate(`/assistant?mesh=find&query=${encodeURIComponent(entry.displayName)}`),
              }
            : undefined,
          onSelect: () =>
            navigate(
              `/space?floorId=${encodeURIComponent(entry.floorId)}&seatId=${encodeURIComponent(entry.seatId)}`,
            ),
        })
      }
    }

    // 3. Inbox
    if (canAccessPortal) {
      const inboxItems = inboxQuery.data?.items || []
      inboxItems.slice(0, cap(inboxItems.length)).forEach((item) => {
        items.push({
          id: `inbox-item-${item.id}`,
          scope: 'inbox',
          group: text.searchScopeInbox,
          label: item.title,
          subtitle: [item.requesterName, item.resourceName, item.summary].filter(Boolean).join(' · '),
          badge: item.status === 'pending' ? text.inboxStatusPending : undefined,
          keywords: [item.title, item.requesterName || '', item.resourceName || '', item.summary || '', item.category],
          icon: <InboxOutlined />,
          onSelect: () => navigate(`/inbox?id=${encodeURIComponent(item.id)}`),
        })
      })
    }

    // 4. Software Store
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
        icon: <CloudDownloadOutlined />,
        onSelect: () => navigate(`/software?highlight=${encodeURIComponent(pkg.id)}`),
      })
    })

    // 5. Chats & Heya
    if (canChat) {
      const chats = chatSessionsQuery.data || []
      chats.slice(0, cap(chats.length)).forEach((chat) => {
        items.push({
          id: `chat-session-${chat.id}`,
          scope: 'chat',
          group: text.navChat,
          label: chat.title || text.navChat,
          subtitle: text.navChat,
          keywords: [chat.title || '', 'chat', '对话'],
          icon: <MessageOutlined />,
          onSelect: () => navigate('/chat'),
        })
      })
      if (trimmed) {
        items.push({
          id: 'quick-new-chat',
          scope: 'chat',
          group: text.searchScopeChat,
          label: `${text.searchStartChatWithQuery} "${trimmed}"`,
          subtitle: text.navChat,
          keywords: [trimmed, 'chat', '对话'],
          icon: <MessageOutlined />,
          onSelect: () => navigate('/chat'),
        })
      }
    }
    if (heyaEnabled) {
      const heyaSessions = heyaSessionsQuery.data || []
      heyaSessions.slice(0, cap(heyaSessions.length)).forEach((sessionItem) => {
        items.push({
          id: `heya-session-${sessionItem.id}`,
          scope: 'chat',
          group: text.navHeya,
          label: sessionItem.title || text.navHeya,
          subtitle: text.navHeya,
          keywords: [sessionItem.title || '', 'heya', '助手'],
          icon: <RobotOutlined />,
          onSelect: () => navigate('/assistant'),
        })
      })
      if (trimmed) {
        items.push({
          id: 'quick-ask-heya',
          scope: 'chat',
          group: text.searchScopeChat,
          label: `${text.searchAskHeyaWithQuery} "${trimmed}"`,
          subtitle: text.navHeya,
          keywords: [trimmed, 'heya', 'assistant', '助手'],
          icon: <RobotOutlined />,
          onSelect: () => navigate('/assistant'),
        })
      }
    }

    // 6. Commands & Quick Navigation
    items.push(
      {
        id: 'nav-home',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.home,
        subtitle: text.portalApplications,
        keywords: ['home', 'portal', 'apps', '首页', '门户', '应用'],
        icon: <HomeOutlined />,
        onSelect: () => navigate('/home'),
      },
      {
        id: 'nav-colleague-works',
        scope: 'apps',
        group: text.commandPaletteGroupNavigate,
        label: text.portalColleagueWorks,
        subtitle: text.home,
        keywords: ['works', 'colleague', '作品', '同事作品'],
        icon: <AppstoreOutlined />,
        onSelect: () => navigate('/home?tab=colleague_works'),
      },
      {
        id: 'nav-my-apps',
        scope: 'apps',
        group: text.commandPaletteGroupNavigate,
        label: text.portalMyApps,
        subtitle: text.home,
        keywords: ['my apps', 'hosting', '我的作品', '托管'],
        icon: <AppstoreOutlined />,
        onSelect: () => navigate('/home?tab=my_apps'),
      },
    )
    if (canChat) {
      items.push({
        id: 'nav-chat',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.commandOpenOrdinaryChat,
        subtitle: text.navChat,
        keywords: ['chat', '对话', '聊天', 'ai'],
        icon: <MessageOutlined />,
        onSelect: () => navigate('/chat'),
      })
    }
    if (heyaEnabled) {
      items.push({
        id: 'nav-assistant',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.commandOpenHeyaAssistant,
        subtitle: text.navHeya,
        keywords: ['heya', 'assistant', '助手'],
        icon: <RobotOutlined />,
        onSelect: () => navigate('/assistant'),
      })
    }
    if (canAccessPortal) {
      items.push(
        {
          id: 'nav-inbox',
          scope: 'commands',
          group: text.commandPaletteGroupNavigate,
          label: text.navInbox,
          subtitle: text.inbox,
          keywords: ['inbox', 'approval', '收件箱', '待办', '审批'],
          icon: <InboxOutlined />,
          onSelect: () => navigate('/inbox'),
        },
        {
          id: 'nav-space',
          scope: 'commands',
          group: text.commandPaletteGroupNavigate,
          label: text.navSpace,
          subtitle: spaceText.subtitle,
          keywords: ['space', 'office', 'map', '办公区', '办公空间', '空间', '找人', '工位'],
          icon: <CompassOutlined />,
          onSelect: () => navigate('/space'),
        },
        {
          id: 'action-space-3d-browser',
          scope: 'commands',
          group: text.commandPaletteGroupActions,
          label: spaceText.open3DInBrowser,
          keywords: ['3d', 'space', 'floor', 'editor', '楼层'],
          icon: <CompassOutlined />,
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
        icon: <WifiOutlined />,
        onSelect: () => navigate('/network'),
      },
      {
        id: 'nav-vpn',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.navVPN,
        subtitle: text.vpn,
        keywords: ['vpn', 'wireguard', '隧道'],
        icon: <GlobalOutlined />,
        onSelect: () => navigate('/vpn'),
      },
      {
        id: 'nav-proxy',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.navProxy,
        subtitle: text.networkProxyTab,
        keywords: ['proxy', 'mihomo', '代理', '规则'],
        icon: <ApiOutlined />,
        onSelect: () => navigate('/proxy'),
      },
      {
        id: 'nav-security',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.navSecurity,
        subtitle: text.securityTitle,
        keywords: ['security', 'mfa', 'totp', 'usb', '安全', '认证'],
        icon: <SafetyCertificateOutlined />,
        onSelect: () => navigate('/security'),
      },
      {
        id: 'nav-software',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.software,
        keywords: ['software', 'install', 'store', '软件库', '软件', '商店'],
        icon: <CloudDownloadOutlined />,
        onSelect: () => navigate('/software'),
      },
      {
        id: 'nav-profile',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.searchOpenProfile,
        keywords: ['profile', 'account', '个人资料', '账号'],
        icon: <UserOutlined />,
        onSelect: () => navigate('/profile'),
      },
      {
        id: 'nav-settings',
        scope: 'commands',
        group: text.commandPaletteGroupNavigate,
        label: text.searchOpenSettings,
        keywords: ['settings', 'preferences', '设置'],
        icon: <SettingOutlined />,
        onSelect: () => navigate('/settings'),
      },
      {
        id: 'action-network-doctor',
        scope: 'commands',
        group: text.commandPaletteGroupActions,
        label: text.searchOpenDoctor,
        keywords: ['doctor', 'diagnostic', '体检', '诊断'],
        icon: <MedicineBoxOutlined />,
        onSelect: () => navigate('/settings?doctor=1'),
      },
      {
        id: 'action-companion',
        scope: 'commands',
        group: text.commandPaletteGroupActions,
        label: text.commandOpenCompanion,
        keywords: ['companion', '伴随窗', 'mesh'],
        icon: <DesktopOutlined />,
        onSelect: () => {
          void showCompanionWindow().catch(() => undefined)
        },
      },
      {
        id: 'action-switch-server',
        scope: 'commands',
        group: text.commandPaletteGroupActions,
        label: text.changeServer,
        keywords: ['server', 'switch', '切服', '服务器'],
        icon: <SwapOutlined />,
        onSelect: () => navigate('/settings'),
      },
      {
        id: 'appearance-toggle-theme',
        scope: 'commands',
        group: text.commandPaletteGroupAppearance,
        label: text.searchToggleTheme,
        keywords: ['theme', 'dark', 'light', '主题', '深色', '浅色'],
        icon: toggleToDark ? <MoonOutlined /> : <SunOutlined />,
        onSelect: () => setThemeMode(toggleToDark ? 'dark' : 'light'),
      },
      {
        id: 'appearance-light',
        scope: 'commands',
        group: text.commandPaletteGroupAppearance,
        label: text.commandSwitchThemeLight,
        keywords: ['light', 'theme', '浅色'],
        icon: <SunOutlined />,
        onSelect: () => setThemeMode('light'),
      },
      {
        id: 'appearance-dark',
        scope: 'commands',
        group: text.commandPaletteGroupAppearance,
        label: text.commandSwitchThemeDark,
        keywords: ['dark', 'theme', '深色'],
        icon: <MoonOutlined />,
        onSelect: () => setThemeMode('dark'),
      },
      {
        id: 'appearance-system',
        scope: 'commands',
        group: text.commandPaletteGroupAppearance,
        label: text.commandSwitchThemeSystem,
        keywords: ['system', 'theme', '跟随系统'],
        icon: <DesktopOutlined />,
        onSelect: () => setThemeMode('system'),
      },
      {
        id: 'appearance-locale',
        scope: 'commands',
        group: text.commandPaletteGroupAppearance,
        label: text.commandToggleLocale,
        keywords: ['language', 'locale', 'english', '中文', '语言'],
        icon: <TranslationOutlined />,
        onSelect: () => setLocale(locale === 'en_US' ? 'zh_CN' : 'en_US'),
      },
    )

    return items
  }, [
    activeScope,
    canAccessPortal,
    canChat,
    chatSessionsQuery.data,
    colleagueQuery.data?.items,
    heyaEnabled,
    heyaSessionsQuery.data,
    inboxQuery.data?.items,
    locale,
    myAppsQuery.data?.items,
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
      tabs.push({ id: 'inbox', label: text.searchScopeInbox, count: counts.inbox })
    }
    tabs.push({ id: 'software', label: text.searchScopeSoftware, count: counts.software })
    if (canChat || heyaEnabled) {
      tabs.push({ id: 'chat', label: text.searchScopeChat, count: counts.chat })
    }
    tabs.push({ id: 'commands', label: text.searchScopeCommands, count: counts.commands })
    return tabs
  }, [allItems, canAccessPortal, canChat, heyaEnabled, text, trimmed])

  return { items: allItems, scopes, loading }
}
