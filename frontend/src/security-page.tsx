import { SafetyCertificateOutlined } from '@ant-design/icons'
import { Alert, Tag } from 'antd'
import { useOutletContext } from 'react-router-dom'
import { ChannelControlsPanel } from '@/channel-controls-panel'
import { useText } from '@/i18n'
import type { EndpointOnboardingStatus } from '@/native/host'
import { Page } from '@/pages'
import { AccountSecuritySection } from '@/portal/account-security-section'
import { useAppStore } from '@/store'

type EndpointOnboardingControls = {
  status?: EndpointOnboardingStatus
  working: boolean
  retry: () => Promise<unknown>
  change: (action: 'remove' | 'restart') => Promise<EndpointOnboardingStatus>
}

export function SecurityPage() {
  const text = useText()
  const onboarding = useOutletContext<EndpointOnboardingControls | null>()
  const host = useAppStore((state) => state.host)
  const platform = host?.app.platform ?? 'unknown'
  const arch = host?.app.arch ?? ''
  const isWindows = platform === 'windows'

  const state = onboarding?.status?.state
  const statusBadge =
    state === 'enrolled'
      ? { label: text.securityDeviceEnrolled, color: 'green' as const }
      : state === 'pending'
        ? { label: text.securityDevicePending, color: 'gold' as const }
        : state === 'conflict' || state === 'revoked' || state === 'recovery_required' || state === 'rejected'
          ? { label: text.securityDeviceAttention, color: 'error' as const }
          : { label: text.securityDeviceOffline, color: 'default' as const }

  return (
    <Page hideHeader title={text.securityTitle}>
      <div className="settings-group">
        <div className="settings-group-label">{text.securityDeviceCardTitle}</div>
        <section aria-label={text.securityDeviceCardTitle} className="workspace-card">
          <div className="workspace-card-header">
            <h2 className="workspace-card-title">
              <SafetyCertificateOutlined style={{ marginRight: 8 }} />
              {text.securityDeviceCardTitle}
            </h2>
            <Tag color={statusBadge.color}>{statusBadge.label}</Tag>
          </div>
          <div className="security-device-grid">
            <div className="security-device-tile">
              <span className="security-device-tile-label">{text.securityDevicePlatform}</span>
              <span className="security-device-tile-value">
                {arch ? `${platform} / ${arch}` : platform}
              </span>
            </div>
            <div className="security-device-tile">
              <span className="security-device-tile-label">{text.securityDeviceHostname}</span>
              <span className="security-device-tile-value" title={host?.app.hostname}>
                {host?.app.hostname || text.noValue}
              </span>
            </div>
            <div className="security-device-tile">
              <span className="security-device-tile-label">{text.securityDeviceId}</span>
              <span className="security-device-tile-value tabular-nums" title={host?.app.deviceId}>
                {host?.app.deviceId || text.noValue}
              </span>
            </div>
            <div className="security-device-tile">
              <span className="security-device-tile-label">{text.securityDeviceStatus}</span>
              <span className="security-device-tile-value">{statusBadge.label}</span>
            </div>
          </div>
        </section>
      </div>

      <div className="settings-group">
        <div className="settings-group-label">{text.securityChannelsCardTitle}</div>
        <section aria-label={text.securityChannelsCardTitle} className="workspace-card">
          <div className="workspace-card-header">
            <h2 className="workspace-card-title">{text.securityChannelsCardTitle}</h2>
            <Tag>{isWindows ? 'Windows' : platform}</Tag>
          </div>
          {isWindows ? (
            <ChannelControlsPanel />
          ) : (
            <Alert showIcon title={text.securityChannelsUnsupportedPlatform} type="info" />
          )}
        </section>
      </div>

      <div className="workspace-card">
        <AccountSecuritySection />
      </div>
    </Page>
  )
}
