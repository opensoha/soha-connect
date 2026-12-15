import { VPNRecovery } from '@/vpn-recovery'
import { AdmissionContinuity } from '@/admission-continuity'
import {
  Component,
  type ErrorInfo,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  ApiOutlined,
  CloudDownloadOutlined,
  CloseOutlined,
  CompassOutlined,
  GlobalOutlined,
  HomeOutlined,
  InboxOutlined,
  MessageOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SettingOutlined,
  SwapOutlined,
  UserOutlined,
  WifiOutlined,
} from '@ant-design/icons'
import { Alert, App, Avatar, Badge, Button, Popover, Result, Spin, Tooltip } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  MemoryRouter,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom'
import {
  ApiError,
  buildWebSpaceURL,
  getBootstrap,
  listPortalInboxItems,
  logoutServer,
  registerEndpointDevice,
  restoreSession,
  setSessionListener,
} from '@/api'
import { applyBranding } from '@/branding'
import { AssistantPage } from '@/assistant'
import { ConnectionPage, LoginPage } from '@/auth-pages'
import {
  CommandPalette,
  type CommandScope,
  GLOBAL_SEARCH_EVENT,
} from '@/components/command-palette'
import { useGlobalSearch } from '@/components/use-global-search'
import { WindowControls, WindowDragStrip } from '@/components/window-controls'
import { HomePage } from '@/home-page'
import { useText } from '@/i18n'
import { InboxPage } from '@/inbox-page'
import { MeshCompanion } from '@/mesh-companion'
import {
  checkServer,
  clearHostSession,
  endpointOnboarding,
  getHostState,
  getUpdateStatus,
  installUpdate,
  openBrowserURL,
  sendHostNotification,
  toggleMaximizeMainWindow,
  updateHostTrayState,
} from '@/native/host'
import { useNotificationPreferences } from '@/notification-preferences'
import {
  NetworkPage,
  ProfilePage,
  ProxyPage,
  SecurityPage,
  SettingsPage,
  SoftwarePage,
  VPNPage,
  connectionMessage,
} from '@/pages'
import { PortalApplicationPage } from '@/portal-pages'
import { SpacePage } from '@/space/space-page'
import { useSpaceActivityBeacon } from '@/space/use-space-activity-beacon'
import { useSpacePeopleIndex } from '@/space/use-space-people-index'
import { useAppStore } from '@/store'
import { avatarURL, displayName } from '@/types'
import { useHeyaAccess } from '@/use-heya-access'

export function DesktopApp({ initialEntries }: { initialEntries?: string[] } = {}) {
  const text = useText()
  return (
    <ErrorBoundary
      reloadLabel={text.reload}
      subTitle={text.renderFailedHelp}
      title={text.renderFailed}
    >
      <MemoryRouter initialEntries={initialEntries}>
        <SessionBridge />
        <TrayStateSync />
        <DesktopNotificationBridge />
        <MeshInboxNavigation />
        <Routes>
          <Route path="/companion" element={<MeshCompanion />} />
          <Route path="/" element={<StartupPage />} />
          <Route path="/connect" element={<ConnectionPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route element={<AuthGuard />}>
            <Route element={<DesktopShell />}>
              <Route path="/home" element={<HomePage />} />
              <Route path="/space" element={<SpacePage />} />
              <Route path="/portal" element={<PortalRedirect />} />
              <Route path="/inbox" element={<InboxPage />} />
              <Route path="/chat" element={<AssistantPage ordinary />} />
              <Route path="/assistant" element={<HeyaRoute />} />
              <Route path="/portal/applications/:applicationId" element={<PortalApplicationPage />} />
              <Route path="/network" element={<NetworkPage />} />
              <Route path="/vpn" element={<VPNPage />} />
              <Route path="/proxy" element={<ProxyPage />} />
              <Route path="/security" element={<SecurityPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/software" element={<SoftwarePage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </MemoryRouter>
    </ErrorBoundary>
  )
}

function PortalRedirect() {
  const { search } = useLocation()
  return <Navigate replace to={`/home${search}`} />
}

function HeyaRoute() {
  const { heyaEnabled, isLoading } = useHeyaAccess()
  if (isLoading) {
    return (
      <div className="startup-state" role="status">
        <Spin />
      </div>
    )
  }
  if (!heyaEnabled) {
    return <Navigate replace to="/chat" />
  }
  return <AssistantPage />
}

function shortHostLabel(serverUrl?: string | null): string {
  if (!serverUrl) return ''
  try {
    return new URL(serverUrl).host
  } catch {
    return serverUrl
  }
}

function TrayStateSync() {
  const location = useLocation()
  const locale = useAppStore((state) => state.locale)
  const connectionStatus = useAppStore((state) => state.connection?.status ?? 'checking')
  const serverUrl = useAppStore((state) => state.host?.serverUrl ?? '')
  const hostedAlias = useAppStore((state) => state.host?.hostedAllocation?.alias ?? '')
  const session = useAppStore((state) => state.session)
  const canAccessPortal = useAppStore((state) =>
    Boolean(state.bootstrap?.permissionSnapshot.permissionKeys?.includes('identity.portal.view')),
  )

  const inboxSummary = useQuery({
    queryKey: ['portal', 'inbox', 'summary'],
    queryFn: () => listPortalInboxItems({ view: 'actionable', limit: 1 }),
    enabled: location.pathname !== '/companion' && Boolean(session && canAccessPortal),
    staleTime: 60_000,
    retry: false,
  })
  const pendingCount = session ? (inboxSummary.data?.counts.totalActionable ?? 0) : 0
  const serverLabel = hostedAlias || shortHostLabel(serverUrl)

  useEffect(() => {
    if (location.pathname === '/companion') return
    void updateHostTrayState({
      locale,
      connectionStatus,
      serverLabel,
      pendingCount,
    }).catch(() => undefined)
  }, [connectionStatus, locale, location.pathname, pendingCount, serverLabel])

  return null
}

function DesktopNotificationBridge() {
  const navigate = useNavigate()
  const location = useLocation()
  const text = useText()
  const session = useAppStore((state) => state.session)
  const canAccessPortal = useAppStore((state) =>
    Boolean(state.bootstrap?.permissionSnapshot.permissionKeys?.includes('identity.portal.view')),
  )
  const prefs = useNotificationPreferences()
  const seenIdsRef = useRef<Set<string> | null>(null)

  useEffect(() => {
    if (location.pathname === '/companion') return
    const onNavigateTarget = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string }>).detail
      const path = detail?.path?.trim()
      if (!path) return
      if (
        path.startsWith('/inbox') ||
        path.startsWith('/assistant') ||
        path.startsWith('/space')
      ) {
        navigate(path)
      }
    }
    window.addEventListener('soha-navigate-target', onNavigateTarget)
    return () => window.removeEventListener('soha-navigate-target', onNavigateTarget)
  }, [location.pathname, navigate])

  const inboxSummary = useQuery({
    queryKey: ['portal', 'inbox', 'summary'],
    queryFn: () => listPortalInboxItems({ view: 'actionable', limit: 1 }),
    enabled: location.pathname !== '/companion' && Boolean(session && canAccessPortal),
    staleTime: 60_000,
    retry: false,
  })

  useEffect(() => {
    if (!session) {
      seenIdsRef.current = null
      return
    }
    const items = inboxSummary.data?.items
    if (!items) return
    if (seenIdsRef.current === null) {
      seenIdsRef.current = new Set(items.map((item) => item.id))
      return
    }
    const seen = seenIdsRef.current
    const focusedOnInbox =
      typeof document !== 'undefined' &&
      document.hasFocus() &&
      location.pathname === '/inbox'
    for (const item of items) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      if (!prefs.enabled || !prefs.approvals || focusedOnInbox) continue
      void sendHostNotification({
        id: `inbox:${item.id}`,
        category: 'approval',
        title: text.inbox,
        body: item.title,
        targetPath: `/inbox?id=${encodeURIComponent(item.id)}`,
      }).catch(() => undefined)
    }
  }, [inboxSummary.data?.items, location.pathname, prefs.approvals, prefs.enabled, session, text.inbox])

  return null
}

function MeshInboxNavigation() {
  const navigate = useNavigate()
  const location = useLocation()
  useEffect(() => {
    if (location.pathname === '/companion') return
    const openInbox = () => {
      const params = new URLSearchParams(location.pathname === '/assistant' ? location.search : '')
      params.set('mesh', 'inbox')
      navigate(`/assistant?${params}`)
    }
    window.addEventListener('soha-mesh-open-inbox', openInbox)
    return () => window.removeEventListener('soha-mesh-open-inbox', openInbox)
  }, [navigate, location.pathname, location.search])
  return null
}

function StartupPage() {
  const navigate = useNavigate()
  const [label, setLabel] = useState<'checking' | 'restoring'>('checking')
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const setHost = useAppStore((state) => state.setHost)
  const setConnection = useAppStore((state) => state.setConnection)
  const commitSession = useAppStore((state) => state.commitSession)

  useEffect(() => {
    let active = true
    const start = async () => {
      let serverOnline = false
      setFailed(false)
      setLabel('checking')
      try {
        const host = await getHostState()
        if (!active) return
        setHost(host)
        if (
          host.configurationSource === 'hosted' &&
          host.hostedAllocation?.status !== 'resolved'
        ) {
          setConnection({
            status: 'unconfigured',
            serverUrl: host.serverUrl,
            code: 'hosted_alias_unassigned',
          })
          navigate('/login', { replace: true })
          return
        }
        setConnection({ status: 'checking', serverUrl: host.serverUrl })
        const checked = await checkServer(host.serverUrl)
        if (!active) return
        const connection =
          host.configurationSource === 'default' && checked.status === 'offline'
            ? { ...checked, status: 'unconfigured' as const, code: 'server_not_configured' }
            : checked
        setConnection(connection)
        if (connection.status !== 'online') {
          navigate('/login', { replace: true })
          return
        }
        serverOnline = true
        setLabel('restoring')
        const session = await restoreSession()
        if (!active) return
        if (!session) {
          navigate('/login', { replace: true })
          return
        }
        const bootstrap = await getBootstrap()
        if (!active) return
        commitSession(session, bootstrap)
        applyBranding(bootstrap.branding)
        navigate('/home', { replace: true })
      } catch (error) {
        if (!active) return
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          navigate('/login', { replace: true })
          return
        }
        if (serverOnline) {
          setFailed(true)
          return
        }
        navigate('/login', { replace: true })
      }
    }
    void start()
    return () => {
      active = false
    }
  }, [attempt, commitSession, navigate, setConnection, setHost])

  const hostPlatform = useAppStore((state) => state.host?.app.platform)
  const text = useText()
  if (failed) {
    return (
      <div className="startup-shell" data-platform={hostPlatform}>
        <WindowDragStrip />
        <div className="startup-shell-body">
          <Result
            extra={
              <Button
                icon={<ReloadOutlined />}
                onClick={() => setAttempt((current) => current + 1)}
                type="primary"
              >
                {text.retry}
              </Button>
            }
            status="warning"
            subTitle={text.startupFailedHelp}
            title={text.startupFailed}
          />
        </div>
      </div>
    )
  }
  return (
    <div className="startup-shell" data-platform={hostPlatform}>
      <WindowDragStrip />
      <div className="startup-state" role="status">
        <Spin size="large" />
        <span>{text[label]}</span>
      </div>
    </div>
  )
}

function SessionBridge() {
  const { message } = App.useApp()
  const text = useText()
  const queryClient = useQueryClient()
  const commitSession = useAppStore((state) => state.commitSession)
  const clearSession = useAppStore((state) => state.clearSession)
  useEffect(() => {
    setSessionListener((session, bootstrap) => {
      if (session) {
        if (useAppStore.getState().session?.user.userId !== session.user.userId) queryClient.clear()
        commitSession(session, bootstrap)
        return
      }
      clearSession()
      queryClient.clear()
      message.warning(text.sessionExpired)
    })
    return () => setSessionListener(null)
  }, [clearSession, commitSession, message, queryClient, text.sessionExpired])
  return null
}

function AuthGuard() {
  const session = useAppStore((state) => state.session)
  return session ? (
    <>
      <VPNRecovery />
      <AdmissionContinuity />
      <Outlet />
    </>
  ) : (
    <Navigate to="/login" replace />
  )
}

function DesktopShell() {
  return <DesktopShellInner />
}

function WindowChromeBar({ isCustomFrame }: { isCustomFrame: boolean }) {
  return (
    <header
      className="window-chrome-bar"
      onDoubleClick={(event) => {
        if (!isCustomFrame) return
        const target = event.target as HTMLElement | null
        if (target?.closest('button, a, input, select, .window-controls')) return
        void toggleMaximizeMainWindow().catch(() => undefined)
      }}
    >
      <WindowControls variant="header" />
    </header>
  )
}

function DesktopShellInner() {
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const { message } = App.useApp()
  const text = useText()
  const host = useAppStore((state) => state.host)
  const connection = useAppStore((state) => state.connection)
  const session = useAppStore((state) => state.session)
  const bootstrap = useAppStore((state) => state.bootstrap)
  const setConnection = useAppStore((state) => state.setConnection)
  const clearSession = useAppStore((state) => state.clearSession)
  const [checkingConnection, setCheckingConnection] = useState(false)
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState('')
  const [commandOpen, setCommandOpen] = useState(false)
  const [commandScope, setCommandScope] = useState<CommandScope>('all')
  const [commandQuery, setCommandQuery] = useState('')
  const [connectionPopoverOpen, setConnectionPopoverOpen] = useState(false)
  const connectionCheckPending = useRef(false)
  const workspace = useRef<HTMLElement>(null)
  const user = bootstrap?.currentUser || session?.user
  const name = displayName(user) || text.account
  const { canChat, heyaEnabled } = useHeyaAccess()

  const updateQuery = useQuery({
    queryKey: ['update-status'],
    queryFn: getUpdateStatus,
    enabled: Boolean(host?.app.updateSupported),
    refetchInterval: 60_000,
    retry: false,
  })
  const nativeOnboardingSupported = ['windows', 'darwin', 'linux'].includes(host?.app.platform ?? '')
  const deviceRegistration = useQuery({
    queryKey: ['endpoint-device-registration', host?.serverUrl, host?.app.deviceId, session?.user.userId],
    queryFn: async ({ signal }) => {
      const deviceId = host!.app.deviceId!
      const hostname = host!.app.hostname || ''
      const registration = {
        name: hostname || `${host!.app.name} ${host!.app.platform}`,
        ...(hostname ? { hostname } : {}),
        platform: host!.app.platform,
        ...(host!.app.deviceType ? { deviceType: host!.app.deviceType } : {}),
        ...(host!.app.reportedFacts ? { reportedFacts: host!.app.reportedFacts } : {}),
      }
      try {
        await registerEndpointDevice(deviceId, registration)
      } catch (error) {
        if (!nativeOnboardingSupported || !session?.accessToken || !(error instanceof ApiError) || error.status !== 409) {
          throw error
        }
        const handoff = await endpointOnboarding('handoff', session.accessToken, signal)
        if (handoff.state !== 'working') throw error
        await registerEndpointDevice(deviceId, registration)
      }
      return deviceId
    },
    enabled: Boolean(host?.app.deviceId && session?.user.userId),
    staleTime: Infinity,
    retry: 1,
  })
  const enrollmentKey = ['endpoint-onboarding', host?.serverUrl, host?.app.deviceId, session?.user.userId]
  const onboarding = useQuery({
    queryKey: enrollmentKey,
    queryFn: ({ signal }) => endpointOnboarding('sync', session!.accessToken, signal),
    enabled: nativeOnboardingSupported && deviceRegistration.isSuccess && Boolean(session?.accessToken),
    retry: false,
    refetchInterval: (query) =>
      ['removed', 'expired', 'rejected', 'conflict', 'revoked'].includes(query.state.data?.state || '')
        ? false
        : 15_000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
  })
  const changeOnboarding = useMutation({
    mutationFn: async (action: 'remove' | 'restart') => {
      await queryClient.cancelQueries({ queryKey: enrollmentKey })
      return endpointOnboarding(action, session!.accessToken)
    },
    onSuccess: (status) => {
      queryClient.setQueryData(enrollmentKey, status)
      void queryClient.invalidateQueries({ queryKey: ['network-status'] })
    },
  })
  const onboardingState = onboarding.data?.state
  useEffect(() => {
    if (onboardingState === 'enrolled' || onboardingState === 'revoked' || onboardingState === 'removed') {
      void queryClient.invalidateQueries({ queryKey: ['network-status'] })
    }
  }, [onboardingState, queryClient])
  const installMutation = useMutation({
    mutationFn: installUpdate,
    onSuccess: (status) => queryClient.setQueryData(['update-status'], status),
    onError: (error) => message.error(error instanceof Error ? error.message : text.updateFailed),
  })
  const availableUpdate = updateQuery.data?.state === 'available' ? updateQuery.data : undefined

  const refreshConnection = useCallback(async () => {
    if (!host?.serverUrl || connectionCheckPending.current) return
    connectionCheckPending.current = true
    setCheckingConnection(true)
    try {
      setConnection(await checkServer(host.serverUrl))
    } catch {
      setConnection({ status: 'offline', serverUrl: host.serverUrl, code: 'host_unavailable' })
    } finally {
      connectionCheckPending.current = false
      setCheckingConnection(false)
    }
  }, [host?.serverUrl, setConnection])

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshConnection()
    }
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => document.removeEventListener('visibilitychange', refreshWhenVisible)
  }, [refreshConnection])

  useEffect(() => {
    workspace.current?.focus()
  }, [location.pathname])

  const routeDefaultScope = useCallback((pathname: string): CommandScope => {
    if (pathname.startsWith('/home') || pathname.startsWith('/portal')) return 'apps'
    if (pathname.startsWith('/software')) return 'software'
    if (pathname.startsWith('/inbox')) return 'inbox'
    if (pathname.startsWith('/space')) return 'people'
    if (pathname.startsWith('/chat') || pathname.startsWith('/assistant')) return 'chat'
    return 'all'
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return
      const key = event.key.toLowerCase()
      if (key === 'k') {
        event.preventDefault()
        setCommandOpen((open) => {
          if (!open) {
            setCommandScope('all')
            setCommandQuery('')
          }
          return !open
        })
        return
      }
      if (key === 'f') {
        const active = document.activeElement as HTMLElement | null
        const inEditable = Boolean(
          active &&
            (active.tagName === 'INPUT' ||
              active.tagName === 'TEXTAREA' ||
              active.isContentEditable),
        )
        if (inEditable) return
        event.preventDefault()
        setCommandScope(routeDefaultScope(location.pathname))
        setCommandQuery('')
        setCommandOpen(true)
      }
    }
    const onGlobalSearch = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: CommandScope; query?: string }>).detail
      setCommandScope(detail?.scope || 'all')
      setCommandQuery(detail?.query ?? '')
      setCommandOpen(true)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener(GLOBAL_SEARCH_EVENT, onGlobalSearch)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener(GLOBAL_SEARCH_EVENT, onGlobalSearch)
    }
  }, [location.pathname, routeDefaultScope])

  const logout = async () => {
    await queryClient.cancelQueries()
    let remoteFailed = false
    try {
      await logoutServer()
    } catch {
      remoteFailed = true
    }
    try {
      await clearHostSession()
    } catch {
      remoteFailed = true
    }
    clearSession()
    queryClient.clear()
    if (remoteFailed) message.warning(text.signOutFailed)
    navigate('/login', { replace: true })
  }

  const permissionKeys = bootstrap?.permissionSnapshot.permissionKeys ?? []
  const canAccessPortal = permissionKeys.includes('identity.portal.view')
  const inboxSummary = useQuery({
    queryKey: ['portal', 'inbox', 'summary'],
    queryFn: () => listPortalInboxItems({ view: 'actionable', limit: 1 }),
    enabled: Boolean(session && canAccessPortal),
    staleTime: 60_000,
    retry: false,
  })
  const actionableInboxCount = inboxSummary.data?.counts.totalActionable ?? 0
  useSpaceActivityBeacon(Boolean(session && canAccessPortal))
  const spacePeople = useSpacePeopleIndex(Boolean(session && canAccessPortal && commandOpen))

  const openSpaceMapInBrowser = useCallback(() => {
    const serverURL = host?.serverUrl || ''
    if (!serverURL) {
      message.error(text.spaceMapOpenFailed)
      return
    }
    try {
      const spaceURL = buildWebSpaceURL(serverURL)
      void openBrowserURL(spaceURL).catch(() => message.error(text.spaceMapOpenFailed))
    } catch {
      message.error(text.spaceMapOpenFailed)
    }
  }, [host?.serverUrl, message, text.spaceMapOpenFailed])

  const triggerUpdateAction = () => {
    if (!availableUpdate) return
    if (availableUpdate.installMode === 'external') {
      if (availableUpdate.releaseURL) {
        void openBrowserURL(availableUpdate.releaseURL).catch((error) => {
          message.error(error instanceof Error ? error.message : text.updateFailed)
        })
      }
      return
    }
    if (availableUpdate.installMode === 'self') installMutation.mutate()
  }

  type PrimaryNavEntry = {
    path: string
    label: string
    icon: ReactNode
  }

  // Group 1: Daily Work & Collaboration (Home includes merged Portal applications & works)
  const workNavigation: PrimaryNavEntry[] = [
    { path: '/home', label: text.home, icon: <HomeOutlined /> },
    ...(canChat
      ? [{ path: '/chat', label: text.navChat, icon: <MessageOutlined /> }]
      : []),
    ...(heyaEnabled
      ? [{ path: '/assistant', label: text.navHeya, icon: <RobotOutlined /> }]
      : []),
    ...(canAccessPortal
      ? [
          {
            path: '/inbox',
            label: text.navInbox,
            icon: (
              <Badge
                className="nav-inbox-badge"
                count={actionableInboxCount}
                overflowCount={99}
                size="small"
              >
                <InboxOutlined />
              </Badge>
            ),
          },
        ]
      : []),
    ...(canAccessPortal
      ? [{ path: '/space', label: text.navSpace, icon: <CompassOutlined /> }]
      : []),
  ]

  // Group 2: Endpoint Network, Security, Software & Settings
  const endpointNavigation: PrimaryNavEntry[] = [
    { path: '/network', label: text.navNetwork, icon: <WifiOutlined /> },
    { path: '/vpn', label: text.navVPN, icon: <GlobalOutlined /> },
    { path: '/proxy', label: text.navProxy, icon: <ApiOutlined /> },
    { path: '/security', label: text.navSecurity, icon: <SafetyCertificateOutlined /> },
    { path: '/software', label: text.navSoftware, icon: <CloudDownloadOutlined /> },
    {
      path: '/settings',
      label: text.settings,
      icon: (
        <Badge className="nav-update-badge" dot={Boolean(availableUpdate)}>
          <SettingOutlined />
        </Badge>
      ),
    },
  ]

  const { items: commandItems, scopes: commandScopes, loading: commandLoading } = useGlobalSearch({
    open: commandOpen,
    activeScope: commandScope,
    query: commandQuery,
    canAccessPortal,
    canChat,
    heyaEnabled,
    spacePeople,
    navigate,
    openSpaceMapInBrowser,
  })

  const connectionCopy = connection
    ? connectionMessage(connection, text)
    : { title: text.checking, description: text.offlineHelp }
  const connectionClass = checkingConnection ? 'checking' : (connection?.status || 'checking')
  const showUpdatePill = Boolean(
    availableUpdate?.availableVersion &&
      dismissedUpdateVersion !== availableUpdate.availableVersion,
  )
  const isMac = host?.app.platform === 'darwin'
  const isCustomFrame =
    host?.app.platform === 'windows' || host?.app.platform === 'linux'

  const connectionPopoverContent = (
    <div className="connection-popover">
      <div className="connection-popover-header">
        <strong>{text.connectionDetails}</strong>
        <span className={`connection-status-chip ${connectionClass}`}>
          {checkingConnection ? text.checking : connectionCopy.title}
        </span>
      </div>
      <div className="connection-popover-url" title={host?.serverUrl}>
        {host?.serverUrl || '-'}
      </div>
      <p className="connection-popover-desc">{connectionCopy.description}</p>
      <div className="connection-popover-actions">
        <Button
          icon={<ReloadOutlined />}
          loading={checkingConnection}
          onClick={() => void refreshConnection()}
          size="small"
        >
          {text.retry}
        </Button>
        <Button
          icon={<SwapOutlined />}
          onClick={() => {
            setConnectionPopoverOpen(false)
            navigate('/settings')
          }}
          size="small"
        >
          {text.switchServerShortcut}
        </Button>
      </div>
    </div>
  )

  return (
    <div
      className="desktop-shell rail-shell"
      data-platform={host?.app.platform}
    >
      <NavLink
        className="skip-link"
        onClick={(event) => {
          event.preventDefault()
          workspace.current?.focus()
        }}
        to="#main-content"
      >
        {text.skipToContent}
      </NavLink>

      <WindowChromeBar isCustomFrame={isCustomFrame} />

      <div className="shell-body">
        <aside className="sidebar rail-sidebar">
          <Tooltip placement="right" title={`${text.commandPaletteTrigger} (${isMac ? '⌘K' : 'Ctrl+K'})`}>
            <button
              aria-label={text.commandPaletteTrigger}
              className="rail-search-btn"
              onClick={() => {
                setCommandScope('all')
                setCommandQuery('')
                setCommandOpen(true)
              }}
              type="button"
            >
              <span className="rail-nav-icon">
                <SearchOutlined />
              </span>
              <span className="rail-search-kbd">{isMac ? '⌘K' : text.railSearchLabel}</span>
            </button>
          </Tooltip>

          <div aria-hidden="true" className="rail-divider" />

          <nav aria-label={text.desktopNavigation} className="rail-nav">
            {workNavigation.map((item) => (
              <NavLink
                className={({ isActive }) =>
                  `nav-item rail-nav-item${isActive ? ' active' : ''}`
                }
                key={item.path}
                title={item.label}
                to={item.path}
              >
                <span className="nav-item-icon rail-nav-icon">{item.icon}</span>
                <span className="nav-item-label rail-nav-label">{item.label}</span>
              </NavLink>
            ))}

            <div aria-hidden="true" className="rail-divider" />

            {endpointNavigation.map((item) => (
              <NavLink
                className={({ isActive }) =>
                  `nav-item rail-nav-item${isActive ? ' active' : ''}`
                }
                key={item.path}
                title={item.label}
                to={item.path}
              >
                <span className="nav-item-icon rail-nav-icon">{item.icon}</span>
                <span className="nav-item-label rail-nav-label">{item.label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="rail-footer">
            <div className="connection-controls rail-connection-controls">
              <Popover
                content={connectionPopoverContent}
                onOpenChange={setConnectionPopoverOpen}
                open={connectionPopoverOpen}
                placement="rightBottom"
                trigger="click"
              >
                <button
                  aria-live="polite"
                  className={`rail-status-btn connection-indicator ${connectionClass}`}
                  role="status"
                  title={host?.serverUrl || connectionCopy.description}
                  type="button"
                >
                  <span className={`rail-status-dot ${connectionClass}`} />
                  <span className="rail-status-label">
                    {checkingConnection ? text.checking : connectionCopy.title}
                  </span>
                </button>
              </Popover>
              {connection?.status !== 'online' ? (
                <Tooltip placement="right" title={text.retry}>
                  <Button
                    aria-label={text.retry}
                    className="connection-retry-btn"
                    icon={<ReloadOutlined />}
                    loading={checkingConnection}
                    onClick={() => void refreshConnection()}
                    size="small"
                    title={text.retry}
                    type="text"
                  />
                </Tooltip>
              ) : null}
            </div>

            <Tooltip placement="right" title={`${name} · ${text.profile}`}>
              <NavLink
                aria-label={text.profile}
                className={({ isActive }) => `rail-avatar-btn user-summary${isActive ? ' active' : ''}`}
                title={text.profile}
                to="/profile"
              >
                <Avatar icon={<UserOutlined />} size={32} src={avatarURL(user)} />
                <span className="visually-hidden">{text.profile}</span>
              </NavLink>
            </Tooltip>
          </div>
        </aside>

        <div className="workspace-column">
          <main
            aria-label={text.mainContent}
            className="workspace workspace-main soha-solid-surface"
            id="main-content"
            ref={workspace}
            tabIndex={-1}
          >
            {showUpdatePill && availableUpdate ? (
              <div className="update-banner" role="status" style={{ margin: '10px 20px 0' }}>
                <Alert
                  action={
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {availableUpdate.installMode !== 'disabled' ? (
                        <Button
                          loading={installMutation.isPending}
                          onClick={triggerUpdateAction}
                          size="small"
                          type="primary"
                        >
                          {availableUpdate.installMode === 'external'
                            ? (availableUpdate.installerFormat ? text.downloadUpdateInstaller : text.openRelease)
                            : text.installUpdate}
                        </Button>
                      ) : null}
                      <Button
                        aria-label={text.cancel}
                        icon={<CloseOutlined />}
                        onClick={() => setDismissedUpdateVersion(availableUpdate.availableVersion || '')}
                        size="small"
                        type="text"
                      />
                    </div>
                  }
                  showIcon
                  title={`${text.updateAvailable} ${availableUpdate.availableVersion}`}
                  type="info"
                />
              </div>
            ) : null}

            {deviceRegistration.isError ? (
              <Alert
                className="endpoint-registration-alert"
                showIcon
                style={{ margin: '10px 20px 0' }}
                title={text.networkDeviceRegistrationFailed}
                type="warning"
              />
            ) : null}

            <Outlet
              context={{
                status: onboarding.data,
                working: onboarding.isFetching || changeOnboarding.isPending,
                retry: () => onboarding.refetch(),
                change: changeOnboarding.mutateAsync,
                logout,
              }}
            />
          </main>
        </div>
      </div>

      <CommandPalette
        activeScope={commandScope}
        emptyText={text.commandPaletteEmpty}
        footerHint={text.searchHintFooter}
        items={commandItems}
        loading={commandLoading}
        onClose={() => setCommandOpen(false)}
        onQueryChange={setCommandQuery}
        onScopeChange={setCommandScope}
        open={commandOpen}
        placeholder={text.commandPalettePlaceholder}
        query={commandQuery}
        scopes={commandScopes}
      />
    </div>
  )
}

class ErrorBoundary extends Component<
  {
    children: ReactNode
    reloadLabel: string
    subTitle: string
    title: string
  },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {}

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="startup-shell">
        <WindowDragStrip />
        <div className="startup-shell-body">
          <Result
            extra={<Button onClick={() => window.location.reload()}>{this.props.reloadLabel}</Button>}
            status="error"
            subTitle={this.props.subTitle}
            title={this.props.title}
          />
        </div>
      </div>
    )
  }
}
