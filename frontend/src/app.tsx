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
import { AnnouncementBell } from '@/components/announcement-bell'
import { ConnectIcon } from '@/components/connect-icon'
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
  getBootstrap,
  invalidateServerRequests,
  logoutServer,
  registerEndpointDevice,
  restoreSession,
  setSessionListener,
} from '@/api'
import { ConnectionPage, LoginPage } from '@/auth-pages'
import {
  CommandPalette,
  type CommandScope,
} from '@/components/command-palette'
import { useGlobalSearch } from '@/components/use-global-search'
import { WindowControls, WindowDragStrip } from '@/components/window-controls'
import { HomePage } from '@/home-page'
import { useText } from '@/i18n'
import { isMobilePlatform, MobileSettingsPage, MobileShell } from '@/mobile-shell'
import {
  checkServer,
  clearHostSession,
  endpointOnboarding,
  getHostState,
  getUpdateStatus,
  installUpdate,
  openBrowserURL,
  setHostGlobalShortcut,
  toggleMaximizeMainWindow,
  updateHostTrayState,
} from '@/native/host'
import {
  formatAccelerator,
  isEditableTarget,
  isShortcutRecorderActive,
  matchesAccelerator,
  matchQuickNavDigit,
  RAIL_QUICK_NAV_PATHS,
} from '@/shortcuts'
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
import { useAppStore } from '@/store'
import { avatarURL, displayName } from '@/types'

export function DesktopApp({ initialEntries }: { initialEntries?: string[] } = {}) {
  const text = useText()
  const hostReady = useAppStore((state) => Boolean(state.host))
  const mobile = useAppStore((state) => isMobilePlatform(state.host?.app.platform))
  return (
    <ErrorBoundary
      reloadLabel={text.reload}
      subTitle={text.renderFailedHelp}
      title={text.renderFailed}
    >
      <MemoryRouter initialEntries={initialEntries}>
        <SessionBridge />
        {hostReady && !mobile ? (
          <>
            <TrayStateSync />
            <GlobalShortcutSync />
          </>
        ) : null}
        <Routes>
          <Route path="/" element={<StartupPage />} />
          <Route path="/connect" element={<ConnectionPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route element={<AuthGuard />}>
            <Route element={mobile ? <MobileShell /> : <DesktopShell />}>
              <Route path="/home" element={<HomePage />} />
              <Route path="/portal" element={<PortalRedirect />} />
              <Route
                path="/portal/applications/:applicationId"
                element={<PortalApplicationPage />}
              />
              <Route path="/network" element={mobile ? <Navigate to="/home" replace /> : <NetworkPage />} />
              <Route path="/vpn" element={mobile ? <Navigate to="/home" replace /> : <VPNPage />} />
              <Route path="/proxy" element={mobile ? <Navigate to="/home" replace /> : <ProxyPage />} />
              <Route path="/security" element={mobile ? <Navigate to="/home" replace /> : <SecurityPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/software" element={mobile ? <Navigate to="/home" replace /> : <SoftwarePage />} />
              <Route path="/settings" element={mobile ? <MobileSettingsPage /> : <SettingsPage />} />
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

function shortHostLabel(serverUrl?: string | null): string {
  if (!serverUrl) return ''
  try {
    return new URL(serverUrl).host
  } catch {
    return serverUrl
  }
}

function TrayStateSync() {
  const locale = useAppStore((state) => state.locale)
  const connectionStatus = useAppStore((state) => state.connection?.status ?? 'checking')
  const serverUrl = useAppStore((state) => state.host?.serverUrl ?? '')
  const hostedAlias = useAppStore((state) => state.host?.hostedAllocation?.alias ?? '')
  const serverLabel = hostedAlias || shortHostLabel(serverUrl)

  useEffect(() => {
    void updateHostTrayState({
      locale,
      connectionStatus,
      serverLabel,
    }).catch(() => undefined)
  }, [connectionStatus, locale, serverLabel])

  return null
}

function GlobalShortcutSync() {
  const toggleWindow = useAppStore((state) => state.shortcuts.toggleWindow)
  const syncedRef = useRef(false)

  useEffect(() => {
    if (syncedRef.current) return
    syncedRef.current = true
    void setHostGlobalShortcut(toggleWindow).catch(() => undefined)
  }, [toggleWindow])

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
        if (host.configurationSource === 'hosted' && host.hostedAllocation?.status !== 'resolved') {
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
                icon={<ConnectIcon name="refresh-cw" />}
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
  const mobile = useAppStore((state) => isMobilePlatform(state.host?.app.platform))
  return session ? (
    <>
      {!mobile ? <><VPNRecovery /><AdmissionContinuity /></> : null}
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
  const shortcuts = useAppStore((state) => state.shortcuts)
  const setHost = useAppStore((state) => state.setHost)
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
  const serverUrl = host?.serverUrl
  const deviceId = host?.app.deviceId
  const userId = session?.user.userId
  const reportedFacts = host?.app.reportedFacts
  const collectedAt = reportedFacts?.collectedAt

  const updateQuery = useQuery({
    queryKey: ['update-status'],
    queryFn: getUpdateStatus,
    enabled: Boolean(host?.app.updateSupported),
    refetchInterval: 60_000,
    retry: false,
  })
  const nativeOnboardingSupported = ['windows', 'darwin', 'linux'].includes(
    host?.app.platform ?? '',
  )
  const deviceRegistration = useQuery({
    queryKey: ['endpoint-device-registration', serverUrl, deviceId, userId],
    queryFn: async ({ signal }) => {
      const app = host!.app
      const registrationDeviceId = app.deviceId!
      const hostname = app.hostname || ''
      const registration = {
        name: hostname || `${app.name} ${app.platform}`,
        ...(hostname ? { hostname } : {}),
        platform: app.platform,
        ...(app.deviceType ? { deviceType: app.deviceType } : {}),
        ...(reportedFacts ? { reportedFacts } : {}),
      }
      try {
        await registerEndpointDevice(registrationDeviceId, registration)
      } catch (error) {
        if (
          !nativeOnboardingSupported ||
          !session?.accessToken ||
          !(error instanceof ApiError) ||
          error.status !== 409
        ) {
          throw error
        }
        const handoff = await endpointOnboarding('handoff', session.accessToken, signal)
        if (handoff.state !== 'working') throw error
        await registerEndpointDevice(registrationDeviceId, registration)
      }
      return { collectedAt }
    },
    enabled: Boolean(deviceId && userId),
    staleTime: Infinity,
    retry: 1,
    refetchInterval: ({ state }) =>
      state.status === 'error' || (state.data && state.data.collectedAt !== collectedAt)
        ? 60_000
        : false,
    refetchIntervalInBackground: true,
  })
  const { data: registeredDevice, refetch: refetchRegistration } = deviceRegistration
  useEffect(() => {
    if (registeredDevice && registeredDevice.collectedAt !== collectedAt) {
      void refetchRegistration({ cancelRefetch: false })
    }
  }, [collectedAt, refetchRegistration, registeredDevice])

  const enrollmentKey = ['endpoint-onboarding', serverUrl, deviceId, userId]
  const onboarding = useQuery({
    queryKey: enrollmentKey,
    queryFn: ({ signal }) => endpointOnboarding('sync', session!.accessToken, signal),
    enabled:
      nativeOnboardingSupported && Boolean(registeredDevice && session?.accessToken),
    retry: false,
    refetchInterval: (query) =>
      ['removed', 'expired', 'rejected', 'conflict', 'revoked'].includes(
        query.state.data?.state || '',
      )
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
    if (
      onboardingState === 'enrolled' ||
      onboardingState === 'revoked' ||
      onboardingState === 'removed'
    ) {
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
    if (!deviceId || !userId) return
    let active = true
    const timer = window.setInterval(() => {
      void getHostState()
        .then((next) => {
          if (!active || next.serverUrl !== serverUrl || next.app.deviceId !== deviceId) return
          const { host: current, session: currentSession } = useAppStore.getState()
          if (
            current?.serverUrl === serverUrl &&
            current?.app.deviceId === deviceId &&
            currentSession?.user.userId === userId &&
            next.app.reportedFacts?.collectedAt !== current.app.reportedFacts?.collectedAt
          ) {
            setHost(next)
          }
        })
        .catch(() => undefined)
    }, 15 * 60_000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [deviceId, serverUrl, setHost, userId])

  useEffect(() => {
    workspace.current?.focus()
  }, [location.pathname])

  const routeDefaultScope = useCallback((pathname: string): CommandScope => {
    if (pathname.startsWith('/home') || pathname.startsWith('/portal')) return 'apps'
    if (pathname.startsWith('/software')) return 'software'
    return 'all'
  }, [])

  const isMac = host?.app.platform === 'darwin'
  const isCustomFrame = host?.app.platform === 'windows' || host?.app.platform === 'linux'

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || isShortcutRecorderActive()) return
      if (
        shortcuts.commandPalette &&
        matchesAccelerator(event, shortcuts.commandPalette, isMac)
      ) {
        event.preventDefault()
        if (!commandOpen) {
          setCommandScope('all')
          setCommandQuery('')
          setCommandOpen(true)
        } else {
          setCommandOpen(false)
        }
        return
      }
      if (
        shortcuts.contextSearch &&
        matchesAccelerator(event, shortcuts.contextSearch, isMac)
      ) {
        if (isEditableTarget(document.activeElement)) return
        event.preventDefault()
        setCommandScope(routeDefaultScope(location.pathname))
        setCommandQuery('')
        setCommandOpen(true)
        return
      }
      if (
        shortcuts.quickNavDigits &&
        !commandOpen &&
        !isEditableTarget(document.activeElement)
      ) {
        const navIndex = matchQuickNavDigit(event, isMac)
        if (navIndex !== null && RAIL_QUICK_NAV_PATHS[navIndex]) {
          event.preventDefault()
          navigate(RAIL_QUICK_NAV_PATHS[navIndex])
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [
    commandOpen,
    isMac,
    location.pathname,
    navigate,
    routeDefaultScope,
    shortcuts.commandPalette,
    shortcuts.contextSearch,
    shortcuts.quickNavDigits,
  ])

  const logout = async () => {
    useAppStore.getState().setVPNRecovery(null)
    invalidateServerRequests()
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

  const workNavigation: PrimaryNavEntry[] = [
    { path: '/home', label: text.home, icon: <ConnectIcon name="home" /> },
  ]

  const endpointNavigation: PrimaryNavEntry[] = [
    { path: '/network', label: text.navNetwork, icon: <ConnectIcon name="wifi" /> },
    { path: '/vpn', label: text.navVPN, icon: <ConnectIcon name="globe" /> },
    { path: '/proxy', label: text.navProxy, icon: <ConnectIcon name="network" /> },
    { path: '/security', label: text.navSecurity, icon: <ConnectIcon name="shield" /> },
    { path: '/software', label: text.navSoftware, icon: <ConnectIcon name="cloud-download" /> },
    {
      path: '/settings',
      label: text.settings,
      icon: (
        <Badge className="nav-update-badge" dot={Boolean(availableUpdate)}>
          <ConnectIcon name="settings" />
        </Badge>
      ),
    },
  ]

  const {
    items: commandItems,
    scopes: commandScopes,
    loading: commandLoading,
  } = useGlobalSearch({
    open: commandOpen,
    activeScope: commandScope,
    query: commandQuery,
    canAccessPortal,
    navigate,
  })

  const connectionCopy = connection
    ? connectionMessage(connection, text)
    : { title: text.checking, description: text.offlineHelp }
  const connectionClass = checkingConnection ? 'checking' : connection?.status || 'checking'
  const showUpdatePill = Boolean(
    availableUpdate?.availableVersion &&
    dismissedUpdateVersion !== availableUpdate.availableVersion,
  )
  const paletteShortcutLabel = formatAccelerator(shortcuts.commandPalette, isMac)
  const primaryNavigation = [...workNavigation, ...endpointNavigation]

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
          icon={<ConnectIcon name="refresh-cw" />}
          loading={checkingConnection}
          onClick={() => void refreshConnection()}
          size="small"
        >
          {text.retry}
        </Button>
        <Button
          icon={<ConnectIcon name="arrow-left-right" />}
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
    <div className="desktop-shell rail-shell" data-platform={host?.app.platform}>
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
          <NavLink className="rail-brand" to="/home" aria-label={text.appName} title={text.appName}>
            <img src="/logo.svg" alt="" width="32" height="32" />
          </NavLink>
          <div className="rail-middle">
            <nav aria-label={text.desktopNavigation} className="rail-nav">
              {primaryNavigation.map((item, index) => {
                const digitShortcut = shortcuts.quickNavDigits
                  ? formatAccelerator(`CmdOrCtrl+${index + 1}`, isMac)
                  : ''
                const tooltipTitle = digitShortcut
                  ? `${item.label} (${digitShortcut})`
                  : item.label
                return (
                  <Tooltip key={item.path} placement="right" title={tooltipTitle}>
                    <NavLink
                      className={({ isActive }) =>
                        `nav-item rail-nav-item${isActive ? ' active' : ''}`
                      }
                      aria-label={item.label}
                      to={item.path}
                    >
                      <span className="nav-item-icon rail-nav-icon">{item.icon}</span>
                      <span className="nav-item-label rail-nav-label visually-hidden">
                        {item.label}
                      </span>
                    </NavLink>
                  </Tooltip>
                )
              })}
            </nav>
          </div>

          <div className="rail-footer">
            <Tooltip
              placement="right"
              title={
                paletteShortcutLabel
                  ? `${text.commandPaletteTrigger} (${paletteShortcutLabel})`
                  : text.commandPaletteTrigger
              }
            >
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
                  <ConnectIcon name="search" />
                </span>
                <span className="rail-search-kbd visually-hidden">
                  {paletteShortcutLabel || text.railSearchLabel}
                </span>
              </button>
            </Tooltip>
            <AnnouncementBell placement="rightBottom" />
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
                  title={`${connectionCopy.title} · ${host?.serverUrl || connectionCopy.description}`}
                  type="button"
                >
                  <ConnectIcon name="desktop" />
                  <span className={`rail-status-dot ${connectionClass}`} />
                  <span className="rail-status-label visually-hidden">
                    {checkingConnection ? text.checking : connectionCopy.title}
                  </span>
                </button>
              </Popover>
              {connection?.status !== 'online' ? (
                <Tooltip placement="right" title={text.retry}>
                  <Button
                    aria-label={text.retry}
                    className="connection-retry-btn"
                    icon={<ConnectIcon name="refresh-cw" />}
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
                className={({ isActive }) =>
                  `rail-avatar-btn user-summary${isActive ? ' active' : ''}`
                }
                title={text.profile}
                to="/profile"
              >
                <Avatar icon={<ConnectIcon name="user" />} size={32} src={avatarURL(user)} />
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
                            ? availableUpdate.installerFormat
                              ? text.downloadUpdateInstaller
                              : text.openRelease
                            : text.installUpdate}
                        </Button>
                      ) : null}
                      <Button
                        aria-label={text.cancel}
                        icon={<ConnectIcon name="x" />}
                        onClick={() =>
                          setDismissedUpdateVersion(availableUpdate.availableVersion || '')
                        }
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
            extra={
              <Button onClick={() => window.location.reload()}>{this.props.reloadLabel}</Button>
            }
            status="error"
            subTitle={this.props.subTitle}
            title={this.props.title}
          />
        </div>
      </div>
    )
  }
}
