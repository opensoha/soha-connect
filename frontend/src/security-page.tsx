import { useState } from 'react'
import {
  AppstoreOutlined,
  HddOutlined,
  LockOutlined,
  SafetyCertificateOutlined,
  ScanOutlined,
  SyncOutlined,
} from '@ant-design/icons'
import { Button, Tag } from 'antd'
import { useOutletContext } from 'react-router-dom'
import { useText } from '@/i18n'
import type { EndpointOnboardingStatus } from '@/native/host'
import { Page } from '@/pages'
import { useAppStore } from '@/store'
import './styles/security.css'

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
  const [scanPreview, setScanPreview] = useState<'quick' | 'full'>()
  const [checkupPreview, setCheckupPreview] = useState(false)

  const state = onboarding?.status?.state
  const statusBadge =
    state === 'enrolled'
      ? { label: text.securityDeviceEnrolled, color: 'green' as const }
      : state === 'pending'
        ? { label: text.securityDevicePending, color: 'gold' as const }
        : state === 'conflict' || state === 'revoked' || state === 'recovery_required' || state === 'rejected'
          ? { label: text.securityDeviceAttention, color: 'error' as const }
          : { label: text.securityDeviceOffline, color: 'default' as const }
  const checkupItems = [
    { label: text.securityCheckupFirewall, icon: <LockOutlined aria-hidden="true" /> },
    { label: text.securityCheckupEncryption, icon: <HddOutlined aria-hidden="true" /> },
    { label: text.securityCheckupUpdates, icon: <SyncOutlined aria-hidden="true" /> },
    { label: text.securityCheckupStartup, icon: <AppstoreOutlined aria-hidden="true" /> },
  ]

  return (
    <Page hideHeader title={text.securityTitle}>
      <section aria-label={text.securityDeviceCardTitle} className="workspace-card security-card">
        <header className="workspace-card-header">
          <h2 className="workspace-card-title security-card-title">
            <SafetyCertificateOutlined aria-hidden="true" />
            {text.securityDeviceCardTitle}
          </h2>
          <Tag color={statusBadge.color}>{statusBadge.label}</Tag>
        </header>
        <dl className="network-status-values">
          <div>
            <dt>{text.securityDevicePlatform}</dt>
            <dd>{arch ? `${platform} / ${arch}` : platform}</dd>
          </div>
          <div>
            <dt>{text.securityDeviceHostname}</dt>
            <dd>{host?.app.hostname || text.noValue}</dd>
          </div>
          <div>
            <dt>{text.securityDeviceId}</dt>
            <dd className="security-device-id">{host?.app.deviceId || text.noValue}</dd>
          </div>
        </dl>
      </section>

      <div className="security-tools">
        <section aria-label={text.securityScanTitle} className="workspace-card security-card">
          <header className="workspace-card-header">
            <h2 className="workspace-card-title security-card-title">
              <span className="security-tool-icon"><ScanOutlined aria-hidden="true" /></span>
              {text.securityScanTitle}
            </h2>
            <Tag>{text.securityPreview}</Tag>
          </header>
          <p className="security-tool-copy">{text.securityScanDescription}</p>
          <div className="security-scan-options">
            <Button
              aria-pressed={scanPreview === 'quick'}
              onClick={() => setScanPreview('quick')}
              type={scanPreview === 'full' ? 'default' : 'primary'}
            >
              {text.securityQuickScan}
            </Button>
            <Button
              aria-pressed={scanPreview === 'full'}
              onClick={() => setScanPreview('full')}
              type={scanPreview === 'full' ? 'primary' : 'default'}
            >
              {text.securityFullScan}
            </Button>
          </div>
          <p className="security-preview-note" role="status">
            {scanPreview === 'quick'
              ? text.securityQuickScanPreview
              : scanPreview === 'full'
                ? text.securityFullScanPreview
                : text.securityScanUnavailable}
          </p>
        </section>
        <section aria-label={text.securityCheckupTitle} className="workspace-card security-card">
          <header className="workspace-card-header">
            <h2 className="workspace-card-title security-card-title">
              <span className="security-tool-icon"><SafetyCertificateOutlined aria-hidden="true" /></span>
              {text.securityCheckupTitle}
            </h2>
            <Tag>{text.securityPreview}</Tag>
          </header>
          <p className="security-tool-copy">{text.securityCheckupDescription}</p>
          <ul className="security-checkup-items">
            {checkupItems.map(({ label, icon }) => (
              <li key={label}>
                <span className="security-checkup-label">{icon}{label}</span>
                {checkupPreview ? <span className="security-checkup-state">{text.securityNotChecked}</span> : null}
              </li>
            ))}
          </ul>
          <div className="security-checkup-action">
            <Button aria-pressed={checkupPreview} onClick={() => setCheckupPreview((open) => !open)}>
              {text.securityCheckupAction}
            </Button>
          </div>
          <p className="security-preview-note" role="status">
            {checkupPreview ? text.securityCheckupPreview : text.securityCheckupUnavailable}
          </p>
        </section>
      </div>
    </Page>
  )
}
