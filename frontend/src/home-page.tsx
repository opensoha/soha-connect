import {
  AppstoreOutlined,
  ExportOutlined,
  GlobalOutlined,
  LoadingOutlined,
  RightOutlined,
  SafetyCertificateOutlined,
  ShareAltOutlined,
  StarFilled,
  StarOutlined,
  WifiOutlined,
} from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { App, Avatar, Button, Tag } from 'antd'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { buildWebPortalPathURL, getPortalBootstrap } from '@/api'
import { useText } from '@/i18n'
import { isMobilePlatform } from '@/mobile-shell'
import {
  getMihomoAppStatus,
  getNetworkLinkStatus,
  getNetworkStatus,
  openBrowserURL,
  proxyStatus,
} from '@/native/host'
import { Page } from '@/pages'
import { applicationImageURL, usePortalActions } from '@/portal-pages'
import { useAppStore } from '@/store'
import type { IdentityApplication } from '@/types'

function applicationGroup(app: IdentityApplication): string {
  return app.category?.trim() || app.providerType?.trim() || ''
}

function CompactAppChip({
  app,
  portalActions,
  serverUrl,
  text,
}: {
  app: IdentityApplication
  portalActions: ReturnType<typeof usePortalActions>
  serverUrl?: string
  text: ReturnType<typeof useText>
}) {
  const launching =
    portalActions.launch.isPending && portalActions.launch.variables?.id === app.id
  const favoriting =
    portalActions.favorite.isPending &&
    portalActions.favorite.variables?.application.id === app.id
  const favLabel = `${app.favorite ? text.portalUnfavorite : text.portalFavorite} ${app.name}`

  return (
    <div className="connect-shortcut-item">
      <button
        aria-busy={launching}
        aria-label={`${text.portalOpen} ${app.name}`}
        className="connect-shortcut-chip"
        disabled={launching}
        onClick={() => portalActions.launch.mutate(app)}
        type="button"
      >
        <Avatar
          alt={app.name}
          icon={launching ? <LoadingOutlined spin /> : <AppstoreOutlined />}
          shape="square"
          size={22}
          src={launching ? undefined : applicationImageURL(app.iconUrl, serverUrl)}
        />
        <span title={app.name}>{app.name}</span>
      </button>
      <button
        aria-label={favLabel}
        aria-pressed={Boolean(app.favorite)}
        className={`connect-shortcut-fav${app.favorite ? ' is-favorite' : ''}`}
        disabled={favoriting}
        onClick={() =>
          portalActions.favorite.mutate({ application: app, favorite: !app.favorite })
        }
        title={favLabel}
        type="button"
      >
        {app.favorite ? <StarFilled /> : <StarOutlined />}
      </button>
    </div>
  )
}

export function HomePage() {
  const text = useText()
  const { message } = App.useApp()
  const host = useAppStore((state) => state.host)
  const session = useAppStore((state) => state.session)
  const permissionKeys = useAppStore(
    (state) => state.bootstrap?.permissionSnapshot.permissionKeys,
  )
  const canAccessPortal = Boolean(permissionKeys?.includes('identity.portal.view'))
  const mobile = isMobilePlatform(host?.app.platform)
  const portalActions = usePortalActions()

  const linkQuery = useQuery({
    queryKey: ['native-network-link'],
    queryFn: getNetworkLinkStatus,
    enabled: !mobile,
    staleTime: 15_000,
    retry: false,
  })
  const networkQuery = useQuery({
    queryKey: ['network-status'],
    queryFn: getNetworkStatus,
    enabled: !mobile,
    staleTime: 15_000,
    retry: false,
  })
  const proxyAppQuery = useQuery({
    queryKey: ['mihomo-app-status'],
    queryFn: getMihomoAppStatus,
    enabled: !mobile,
    staleTime: 15_000,
    retry: false,
  })
  const proxyWorkbenchQuery = useQuery({
    queryKey: ['proxy-workbench', host?.serverUrl, session?.user.userId],
    queryFn: proxyStatus,
    enabled: !mobile && Boolean(session),
    staleTime: 15_000,
    retry: false,
  })
  const portalQuery = useQuery({
    queryKey: ['portal', 'bootstrap'],
    queryFn: getPortalBootstrap,
    enabled: canAccessPortal,
    staleTime: 60_000,
    retry: false,
  })

  const openPortalInBrowser = () => {
    const serverURL = host?.serverUrl || ''
    if (!serverURL) {
      message.error(text.portalLaunchFailed)
      return
    }
    try {
      const target = buildWebPortalPathURL(serverURL, '/portal')
      void openBrowserURL(target).catch(() => message.error(text.portalLaunchFailed))
    } catch {
      message.error(text.portalLaunchFailed)
    }
  }

  const link = linkQuery.data
  const net = networkQuery.data
  const proxy = proxyAppQuery.data
  const workbench = proxyWorkbenchQuery.data

  const linkSummary = link?.connected
    ? link.openWifiSsid || (link.medium === 'wired' ? text.networkWired : text.networkWifi)
    : text.overviewDisconnected
  const vpnConnected = net?.state === 'connected'
  const vpnDegraded = net?.state === 'degraded'
  const vpnSummary = vpnConnected
    ? text.overviewConnected
    : net?.state === 'connecting'
      ? text.overviewConnecting
      : vpnDegraded
        ? text.overviewDegraded
        : text.overviewDisconnected
  const managedRunning = workbench?.process.state === 'running'
  const managedConfigured = Boolean(
    workbench?.profileId || net?.mihomoMode === 'managed_follow',
  )
  const personalConfigured = Boolean(proxy?.configured)
  const proxyActive = managedRunning || personalConfigured || managedConfigured
  const selectedGroup = workbench?.groups.find((group) => group.selectedNodeId)
  const selectedNodeLabel = selectedGroup?.selectedNodeId
    ? workbench?.nodes.find((node) => node.nodeId === selectedGroup.selectedNodeId)?.label ||
      selectedGroup.selectedNodeId
    : undefined
  const proxySummary = managedRunning
    ? selectedNodeLabel || text.overviewConnected
    : personalConfigured
      ? proxy?.selectedProxy || text.overviewConfigured
      : managedConfigured
        ? text.overviewConfigured
        : text.overviewNotConfigured
  const proxyTagColor = managedRunning ? 'success' : proxyActive ? 'processing' : 'default'
  const enrolled = Boolean(net && net.state !== 'awaiting_enrollment')
  const securitySummary = networkQuery.isError
    ? text.overviewDisconnected
    : !net
      ? text.overviewChecking
      : enrolled
        ? text.overviewEnrolled
        : text.overviewAwaitingEnroll
  const securityTagColor = networkQuery.isError
    ? 'default'
    : !net
      ? 'warning'
      : enrolled
        ? 'success'
        : 'warning'

  const favorites = portalQuery.data?.favorites ?? []
  const [selectedCategory, setSelectedCategory] = useState('')
  const categories = useMemo(
    () =>
      Array.from(
        new Set(
          [
            ...(portalQuery.data?.categories || []),
            ...(portalQuery.data?.applications || []).map(applicationGroup),
          ].filter(Boolean),
        ),
      ),
    [portalQuery.data?.applications, portalQuery.data?.categories],
  )
  const activeCategory =
    selectedCategory && categories.includes(selectedCategory) ? selectedCategory : ''
  const filteredApplications = useMemo(
    () =>
      activeCategory
        ? (portalQuery.data?.applications || []).filter(
            (app) => applicationGroup(app) === activeCategory,
          )
        : (portalQuery.data?.applications || []),
    [activeCategory, portalQuery.data?.applications],
  )

  return (
    <Page hideHeader title={text.home}>
      <section aria-label={text.overviewTitle} className="connect-overview">
        {!mobile ? (
          <div className="connect-overview-grid">
            <Link className="connect-overview-card" to="/network">
              <span className="connect-overview-card__icon">
                <WifiOutlined />
              </span>
              <span className="connect-overview-card__body">
                <span className="connect-overview-card__head">
                  <strong>{text.navNetwork}</strong>
                  <RightOutlined className="connect-overview-card__arrow" />
                </span>
                <span className="connect-overview-card__status">
                  <Tag color={link?.connected ? 'success' : 'default'}>{linkSummary}</Tag>
                </span>
              </span>
            </Link>

            <Link className="connect-overview-card" to="/vpn">
              <span className="connect-overview-card__icon">
                <GlobalOutlined />
              </span>
              <span className="connect-overview-card__body">
                <span className="connect-overview-card__head">
                  <strong>{text.navVPN}</strong>
                  <RightOutlined className="connect-overview-card__arrow" />
                </span>
                <span className="connect-overview-card__status">
                  <Tag color={vpnConnected ? 'success' : vpnDegraded ? 'warning' : 'default'}>
                    {vpnSummary}
                  </Tag>
                </span>
              </span>
            </Link>

            <Link className="connect-overview-card" to="/proxy">
              <span className="connect-overview-card__icon">
                <ShareAltOutlined />
              </span>
              <span className="connect-overview-card__body">
                <span className="connect-overview-card__head">
                  <strong>{text.navProxy}</strong>
                  <RightOutlined className="connect-overview-card__arrow" />
                </span>
                <span className="connect-overview-card__status">
                  <Tag color={proxyTagColor}>{proxySummary}</Tag>
                </span>
              </span>
            </Link>

            <Link className="connect-overview-card" to="/security">
              <span className="connect-overview-card__icon">
                <SafetyCertificateOutlined />
              </span>
              <span className="connect-overview-card__body">
                <span className="connect-overview-card__head">
                  <strong>{text.navSecurity}</strong>
                  <RightOutlined className="connect-overview-card__arrow" />
                </span>
                <span className="connect-overview-card__status">
                  <Tag color={securityTagColor}>{securitySummary}</Tag>
                </span>
              </span>
            </Link>
          </div>
        ) : null}

        {canAccessPortal ? (
          <>
            {favorites.length > 0 ? (
              <section
                aria-label={text.portalPinnedFavorites}
                className="connect-overview-shortcuts"
              >
                <div className="connect-overview-shortcuts__head">
                  <h2>
                    <StarOutlined aria-hidden="true" />
                    <span>{text.portalPinnedFavorites}</span>
                  </h2>
                  <Button
                    icon={<ExportOutlined />}
                    onClick={openPortalInBrowser}
                    size="small"
                    type="link"
                  >
                    {text.overviewOpenPortal}
                  </Button>
                </div>
                <div className="connect-shortcut-grid">
                  {favorites.map((app) => (
                    <CompactAppChip
                      app={app}
                      key={app.id}
                      portalActions={portalActions}
                      serverUrl={host?.serverUrl}
                      text={text}
                    />
                  ))}
                </div>
              </section>
            ) : null}

            <section
              aria-label={text.portalApplications}
              className="connect-overview-shortcuts"
            >
              <div className="connect-overview-shortcuts__head">
                <h2>{text.portalApplications}</h2>
                {favorites.length === 0 ? (
                  <Button
                    icon={<ExportOutlined />}
                    onClick={openPortalInBrowser}
                    size="small"
                    type="link"
                  >
                    {text.overviewOpenPortal}
                  </Button>
                ) : null}
              </div>
              {categories.length > 1 ? (
                <div
                  aria-label={text.portalCategory}
                  className="connect-overview-categories"
                  role="group"
                >
                  <button
                    aria-pressed={!activeCategory}
                    className="connect-category-pill"
                    onClick={() => setSelectedCategory('')}
                    type="button"
                  >
                    {text.portalAll}
                  </button>
                  {categories.map((category) => (
                    <button
                      aria-pressed={activeCategory === category}
                      className="connect-category-pill"
                      key={category}
                      onClick={() => setSelectedCategory(category)}
                      type="button"
                    >
                      {category}
                    </button>
                  ))}
                </div>
              ) : null}
              {filteredApplications.length > 0 ? (
                <div className="connect-shortcut-grid">
                  {filteredApplications.map((app) => (
                    <CompactAppChip
                      app={app}
                      key={app.id}
                      portalActions={portalActions}
                      serverUrl={host?.serverUrl}
                      text={text}
                    />
                  ))}
                </div>
              ) : !portalQuery.isLoading ? (
                <p className="connect-overview-empty">
                  {activeCategory ? text.portalNoMatches : text.portalEmpty}
                </p>
              ) : null}
            </section>
          </>
        ) : null}
      </section>
    </Page>
  )
}
