import { useState } from 'react'
import { ArrowLeftOutlined } from '@ant-design/icons'
import { App, Button, Select } from 'antd'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { AnnouncementBell } from '@/components/announcement-bell'
import { ConnectIcon } from '@/components/connect-icon'
import { useText } from '@/i18n'
import { checkServer } from '@/native/host'
import { Page, SettingRow, connectionMessage } from '@/pages'
import { useAppStore } from '@/store'
import './styles/mobile.css'

export function isMobilePlatform(platform?: string): boolean {
  return platform === 'ios' || platform === 'android'
}

export function MobileShell() {
  const text = useText()
  const { pathname } = useLocation()
  const nav = [
    { path: '/home', icon: 'home', label: text.home },
    { path: '/profile', icon: 'user', label: text.profile },
    { path: '/settings', icon: 'settings', label: text.settings },
  ] as const

  return (
    <div className="mobile-shell">
      <header className="mobile-app-bar">
        {pathname.startsWith('/portal/applications/') ? (
          <Link aria-label={text.portalBack} className="mobile-back" to="/home">
            <ArrowLeftOutlined />
          </Link>
        ) : (
          <img src="/logo.svg" alt="" width="24" height="24" />
        )}
        <strong>{text.appName}</strong>
        <AnnouncementBell className="mobile-bell-btn" placement="bottomRight" />
      </header>
      <main aria-label={text.mainContent} className="mobile-workspace">
        <Outlet />
      </main>
      <nav aria-label={text.appName} className="mobile-navigation">
        {nav.map(({ path, icon, label }) => (
          <NavLink key={path} to={path}>
            <ConnectIcon name={icon} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

export function MobileSettingsPage() {
  const text = useText()
  const { message } = App.useApp()
  const host = useAppStore((state) => state.host)
  const connection = useAppStore((state) => state.connection)
  const setConnection = useAppStore((state) => state.setConnection)
  const locale = useAppStore((state) => state.locale)
  const setLocale = useAppStore((state) => state.setLocale)
  const themeMode = useAppStore((state) => state.themeMode)
  const setThemeMode = useAppStore((state) => state.setThemeMode)
  const [checking, setChecking] = useState(false)
  const copy = connection ? connectionMessage(connection, text) : { title: text.checking }
  const refresh = async () => {
    if (!host?.serverUrl) return
    setChecking(true)
    try {
      setConnection(await checkServer(host.serverUrl))
    } catch {
      message.error(text.offlineHelp)
    } finally {
      setChecking(false)
    }
  }

  return (
    <Page hideHeader title={text.settings}>
      <section className="workspace-card mobile-settings-card">
        <h2 className="workspace-card-title">{text.connectionDetails}</h2>
        <p className="mobile-server-address">{host?.serverUrl || text.noValue}</p>
        <p role="status">{checking ? text.checking : copy.title}</p>
        <div className="mobile-settings-actions">
          <Button disabled={!host?.serverUrl} loading={checking} onClick={() => void refresh()}>{text.retry}</Button>
          {!host?.managedByEnvironment ? <Link to="/connect">{text.switchServerShortcut}</Link> : null}
        </div>
      </section>
      <section className="workspace-card mobile-settings-card">
        <h2 className="workspace-card-title">{text.appearance}</h2>
        <SettingRow label={text.theme}>
          <Select
            aria-label={text.theme}
            onChange={setThemeMode}
            options={[
              { label: text.themeSystem, value: 'system' },
              { label: text.themeLight, value: 'light' },
              { label: text.themeDark, value: 'dark' },
            ]}
            value={themeMode}
          />
        </SettingRow>
        <SettingRow label={text.language}>
          <Select
            aria-label={text.language}
            onChange={setLocale}
            options={[
              { label: '简体中文', value: 'zh_CN' },
              { label: 'English', value: 'en_US' },
            ]}
            value={locale}
          />
        </SettingRow>
      </section>
    </Page>
  )
}
