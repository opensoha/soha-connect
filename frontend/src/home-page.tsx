import {
  AppstoreOutlined,
  ExportOutlined,
  GlobalOutlined,
  LoadingOutlined,
  RightOutlined,
  SafetyCertificateOutlined,
  ShareAltOutlined,
  WifiOutlined,
} from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { App, Avatar, Button, Tag } from 'antd'
import { Link } from 'react-router-dom'
import { buildWebPortalPathURL, getPortalBootstrap } from '@/api'
import { useText } from '@/i18n'
import { isMobilePlatform } from '@/mobile-shell'
import {
  getMihomoAppStatus,
  getNetworkLinkStatus,
  getNetworkStatus,
  openBrowserURL,
} from '@/native/host'
import { Page } from '@/pages'
import { applicationImageURL, usePortalActions } from '@/portal-pages'
import { useAppStore } from '@/store'

function platformLabel(platform?: string, arch?: string): string {
  const os =
    platform === 'darwin'
      ? 'macOS'
      : platform === 'windows'
        ? 'Windows'
        : platform === 'linux'
          ? 'Linux'
          : platform || ''
  return [os, arch].filter(Boolean).join(' · ')
}

export function HomePage() {
  const text = useText()
  const { message } = App.useApp()
  const host = useAppStore((state) => state.host)
  const connection = useAppStore((state) => state.connection)
  const permissionKeys = useAppStore(
    (state) => state.bootstrap?.permissionSnapshot.permissionKeys,
  )
  const canAccessPortal = Boolean(permissionKeys?.includes('identity.portal.view'))
  const mobile = isMobilePlatform(host?.app.platform)
  const portalActions = usePortalActions()

  const linkQuery = useQuery({
    queryKey: ['overview', 'network-link'],
    queryFn: getNetworkLinkStatus,
    enabled: !mobile,
    staleTime: 15_000,
    retry: false,
  })
  const networkQuery = useQuery({
    queryKey: ['overview', 'network-status'],
    queryFn: getNetworkStatus,
    enabled: !mobile,
    staleTime: 15_000,
    retry: false,
  })
  const proxyQuery = useQuery({
    queryKey: ['overview', 'proxy-status'],
    queryFn: getMihomoAppStatus,
    enabled: !mobile,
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

  const serverOnline = connection?.status === 'online'
  const link = linkQuery.data
  const net = networkQuery.data
  const proxy = proxyQuery.data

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
  const proxyConfigured = Boolean(proxy?.configured)
  const proxySummary = proxyConfigured
    ? proxy?.selectedProxy || text.overviewConfigured
    : text.overviewNotConfigured
  const enrolled = Boolean(net && net.state !== 'awaiting_enrollment')
  const securitySummary = !net
    ? text.overviewChecking
    : enrolled
      ? text.overviewEnrolled
      : text.overviewAwaitingEnroll

  const favorites = portalQuery.data?.favorites ?? []
  const applications = portalQuery.data?.applications ?? []
  const shortcutApps = favorites.length > 0 ? favorites.slice(0, 6) : applications.slice(0, 4)
  const deviceSubtitle = [host?.app.hostname, platformLabel(host?.app.platform, host?.app.arch)]
    .filter(Boolean)
    .join(' · ')

  return (
    <Page hideHeader title={text.home}>
      <section aria-label={text.overviewTitle} className="connect-overview">
        <div className="connect-overview-hero">
          <div className="connect-overview-hero__main">
            <div className="connect-overview-hero__title">
              <h1>{text.overviewTitle}</h1>
              <Tag color={serverOnline ? 'success' : 'default'}>
                {serverOnline ? text.overviewOnline : text.checking}
              </Tag>
            </div>
            <div className="connect-overview-hero__meta">
              <span>{host?.serverUrl || text.noValue}</span>
              {deviceSubtitle ? <span>{deviceSubtitle}</span> : null}
            </div>
          </div>
          {canAccessPortal ? (
            <Button
              icon={<ExportOutlined />}
              onClick={openPortalInBrowser}
              type="primary"
            >
              {text.overviewOpenPortal}
            </Button>
          ) : null}
        </div>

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
                  <Tag color={proxyConfigured ? 'processing' : 'default'}>{proxySummary}</Tag>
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
                  <Tag color={enrolled ? 'success' : 'warning'}>{securitySummary}</Tag>
                </span>
              </span>
            </Link>
          </div>
        ) : null}

        {canAccessPortal && shortcutApps.length > 0 ? (
          <section className="connect-overview-shortcuts">
            <div className="connect-overview-shortcuts__head">
              <h2>{favorites.length > 0 ? text.portalPinnedFavorites : text.overviewQuickLaunch}</h2>
              <Button onClick={openPortalInBrowser} size="small" type="link">
                {text.overviewOpenInBrowser}
              </Button>
            </div>
            <div className="connect-shortcut-row">
              {shortcutApps.map((app) => {
                const launching =
                  portalActions.launch.isPending && portalActions.launch.variables?.id === app.id
                return (
                  <button
                    className="connect-shortcut-chip"
                    disabled={launching}
                    key={app.id}
                    onClick={() => portalActions.launch.mutate(app)}
                    type="button"
                  >
                    <Avatar
                      alt={app.name}
                      icon={launching ? <LoadingOutlined spin /> : <AppstoreOutlined />}
                      shape="square"
                      size={22}
                      src={launching ? undefined : applicationImageURL(app.iconUrl, host?.serverUrl)}
                    />
                    <span title={app.name}>{app.name}</span>
                  </button>
                )
              })}
            </div>
          </section>
        ) : null}
      </section>
    </Page>
  )
}
