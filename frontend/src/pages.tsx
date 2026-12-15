import type { ReactNode } from 'react'
import { ApiError } from '@/api'
import { WorkspacePage } from '@/components/workspace-page'
import type { Text } from '@/i18n'
import { HostError, checkServer, getHostState } from '@/native/host'
import type { ConnectionCheck, HostState } from '@/types'

export { ConnectionPage, LoginPage, MacNetworkAuthorization } from '@/auth-pages'
export { HomePage } from '@/home-page'
export { NetworkPage, ProxyPage, VPNPage } from '@/network-page'
export { ProfilePage } from '@/profile-page'
export { SecurityPage } from '@/security-page'
export { SettingsPage } from '@/settings-page'
export { SoftwarePage } from '@/software-page'

export function Page({
  title,
  description,
  extra,
  layout = 'standard',
  hideHeader = false,
  className,
  children,
}: {
  title: string
  description?: string
  extra?: ReactNode
  layout?: 'standard' | 'canvas'
  hideHeader?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <WorkspacePage
      className={className}
      description={description}
      extra={extra}
      hideHeader={hideHeader}
      layout={layout}
      title={title}
    >
      {children}
    </WorkspacePage>
  )
}

export function SettingRow({
  label,
  description,
  children,
}: {
  label: string
  description?: string
  children: ReactNode
}) {
  return (
    <div className="setting-row">
      <span>
        <strong>{label}</strong>
        {description ? <small title={description}>{description}</small> : null}
      </span>
      <div>{children}</div>
    </div>
  )
}

export async function recoverHostAfterSwitch(
  attemptedConnection: ConnectionCheck,
  setHost: (host: HostState) => void,
  setConnection: (connection: ConnectionCheck) => void,
) {
  const currentHost = await getHostState()
  setHost(currentHost)
  const activated = currentHost.serverUrl === attemptedConnection.serverUrl
  setConnection(
    activated ? attemptedConnection : await checkServer(currentHost.serverUrl),
  )
  return activated
}

export function connectionMessage(connection: ConnectionCheck, text: Text) {
  switch (connection.status) {
    case 'unconfigured':
      return {
        title: text.unconfiguredTitle,
        description: text.unconfiguredHelp,
      }
    case 'checking':
      return { title: text.checking, description: connection.serverUrl }
    case 'not_ready':
      return { title: text.notReadyTitle, description: text.notReadyHelp }
    case 'tls_error':
      return { title: text.tlsTitle, description: text.tlsHelp }
    case 'incompatible':
      return {
        title: text.incompatibleTitle,
        description: text.incompatibleHelp,
      }
    case 'offline':
      return { title: text.offlineTitle, description: text.offlineHelp }
    case 'online':
      return { title: text.connected, description: connection.serverUrl }
  }
}

export function readableError(error: unknown, text: Text): string {
  if (error instanceof HostError || error instanceof ApiError) {
    let message = error.message
    if (error.code === 'network_error' || error.code === 'host_unavailable') {
      message = text.offlineHelp
    }
    if (error.code === 'configuration_managed') message = text.managedAddress
    return error.requestId
      ? `${message} (${text.requestId}: ${error.requestId})`
      : message
  }
  return text.offlineHelp
}
