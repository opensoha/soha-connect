import { useMemo, useState } from 'react'
import {
  CopyOutlined,
  DeleteOutlined,
  ExportOutlined,
  KeyOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Input,
  Modal,
  Popconfirm,
  Skeleton,
  Space,
  Tag,
  Typography,
} from 'antd'
import { ApiError, buildWebPortalPathURL } from '@/api'
import { usePortalExtraText } from '@/i18n/portal-extra-i18n'
import { openBrowserURL } from '@/native/host'
import { useAppStore } from '@/store'
import {
  detectPasskeySupport,
  extractTotpSecret,
  mfaApi,
  type MFAEnrollmentChallenge,
} from './mfa-api'
import './portal-extra.css'

export function AccountSecuritySection() {
  const t = usePortalExtraText()
  const { message } = App.useApp()
  const queryClient = useQueryClient()
  const serverURL = useAppStore((state) => state.host?.serverUrl)

  const [totpChallenge, setTotpChallenge] = useState<MFAEnrollmentChallenge | null>(null)
  const [totpCode, setTotpCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)

  const passkeyInfo = useMemo(() => detectPasskeySupport(), [])

  const credentialsQuery = useQuery({
    queryKey: ['identity', 'mfa', 'credentials'],
    queryFn: mfaApi.listCredentials,
    retry: false,
  })

  const serverUnsupported =
    credentialsQuery.isError &&
    credentialsQuery.error instanceof ApiError &&
    (credentialsQuery.error.status === 404 || credentialsQuery.error.status === 501)

  const noPermission =
    credentialsQuery.isError &&
    credentialsQuery.error instanceof ApiError &&
    (credentialsQuery.error.status === 401 || credentialsQuery.error.status === 403)

  const beginTotpMutation = useMutation({
    mutationFn: mfaApi.beginTOTPEnrollment,
    onSuccess: (challenge) => {
      setTotpChallenge(challenge)
      setTotpCode('')
    },
    onError: (err) => message.error(err instanceof ApiError ? err.message : t.mfaTotpEnrollFailed),
  })

  const verifyTotpMutation = useMutation({
    mutationFn: () => mfaApi.verifyChallenge(totpChallenge!.challengeId, totpCode.trim()),
    onSuccess: async () => {
      message.success(t.mfaTotpVerified)
      setTotpChallenge(null)
      setTotpCode('')
      await queryClient.invalidateQueries({ queryKey: ['identity', 'mfa', 'credentials'] })
    },
    onError: (err) => message.error(err instanceof ApiError ? err.message : t.mfaTotpVerifyFailed),
  })

  const revokeMutation = useMutation({
    mutationFn: (credentialId: string) => mfaApi.revokeCredential(credentialId),
    onSuccess: async () => {
      message.success(t.mfaTotpRevoked)
      await queryClient.invalidateQueries({ queryKey: ['identity', 'mfa', 'credentials'] })
    },
    onError: (err) => message.error(err instanceof ApiError ? err.message : t.mfaActionFailed),
  })

  const recoveryMutation = useMutation({
    mutationFn: mfaApi.regenerateRecoveryCodes,
    onSuccess: (result) => {
      setRecoveryCodes(result.codes)
    },
    onError: (err) =>
      message.error(err instanceof ApiError ? err.message : t.mfaRecoveryGenerateFailed),
  })

  const openPasskeyInBrowser = () => {
    if (!serverURL) {
      message.error(t.mfaPasskeyOpenFailed)
      return
    }
    try {
      const target = buildWebPortalPathURL(serverURL, '/portal/security')
      void openBrowserURL(target).catch(() => message.error(t.mfaPasskeyOpenFailed))
    } catch {
      message.error(t.mfaPasskeyOpenFailed)
    }
  }

  const copyRecoveryCodes = async () => {
    if (!recoveryCodes?.length || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      message.error(t.mfaRecoveryCopyFailed)
      return
    }
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'))
      message.success(t.mfaRecoveryCopied)
    } catch {
      message.error(t.mfaRecoveryCopyFailed)
    }
  }

  const credentials = credentialsQuery.data ?? []
  const mfaEnabled = credentials.length > 0
  const totpSecret = totpChallenge ? extractTotpSecret(totpChallenge.provisioningUri) : null

  return (
    <section aria-label={t.mfaTitle} className="page-section mfa-section" id="security">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0 }}>{t.mfaTitle}</h2>
          <Typography.Text type="secondary">{t.mfaSubtitle}</Typography.Text>
        </div>
        <Space>
          {!credentialsQuery.isLoading && !credentialsQuery.isError ? (
            <Tag color={mfaEnabled ? 'green' : 'default'}>
              {mfaEnabled ? t.mfaStatusEnabled : t.mfaStatusDisabled}
            </Tag>
          ) : null}
          <Button
            aria-label={t.mfaRefresh}
            icon={<ReloadOutlined />}
            loading={credentialsQuery.isFetching}
            onClick={() => void credentialsQuery.refetch()}
            size="small"
          >
            {t.mfaRefresh}
          </Button>
        </Space>
      </div>

      {credentialsQuery.isLoading ? <Skeleton active paragraph={{ rows: 3 }} /> : null}

      {serverUnsupported ? (
        <Alert
          description={t.mfaServerUnsupported}
          showIcon
          title={t.mfaServerUnsupportedTitle}
          type="info"
        />
      ) : noPermission ? (
        <Alert showIcon title={t.mfaNoPermission} type="warning" />
      ) : credentialsQuery.isError ? (
        <Alert
          action={
            <Button onClick={() => void credentialsQuery.refetch()} size="small">
              {t.mfaRetry}
            </Button>
          }
          showIcon
          title={t.mfaLoadFailed}
          type="error"
        />
      ) : null}

      {!credentialsQuery.isLoading && !credentialsQuery.isError ? (
        <>
          <Space wrap>
            <Button
              icon={<SafetyCertificateOutlined />}
              loading={beginTotpMutation.isPending}
              onClick={() => beginTotpMutation.mutate()}
              type="primary"
            >
              {t.mfaTotpEnroll}
            </Button>
            <Button
              icon={<KeyOutlined />}
              loading={recoveryMutation.isPending}
              onClick={() => recoveryMutation.mutate()}
            >
              {t.mfaRecoveryGenerate}
            </Button>
          </Space>

          {credentials.length === 0 ? (
            <Typography.Text type="secondary">{t.mfaCredentialsEmpty}</Typography.Text>
          ) : (
            <ul className="mfa-credential-list">
              {credentials.map((cred) => (
                <li className="mfa-credential-item" key={cred.id}>
                  <div>
                    <Space size={6}>
                      <Typography.Text strong>{cred.displayName}</Typography.Text>
                      <Tag>{cred.type}</Tag>
                    </Space>
                    <div style={{ fontSize: 12, color: 'var(--soha-text-secondary)', marginTop: 2 }}>
                      {t.mfaCredentialCreatedAt}:{' '}
                      {cred.createdAt ? new Date(cred.createdAt).toLocaleString() : '-'}
                    </div>
                  </div>
                  <Popconfirm
                    cancelText={t.mfaCancel}
                    okButtonProps={{ danger: true }}
                    okText={t.mfaConfirm}
                    onConfirm={() => revokeMutation.mutate(cred.id)}
                    title={t.mfaTotpRevokeConfirm}
                  >
                    <Button
                      danger
                      icon={<DeleteOutlined />}
                      loading={
                        revokeMutation.isPending && revokeMutation.variables === cred.id
                      }
                      size="small"
                    >
                      {t.mfaTotpRevoke}
                    </Button>
                  </Popconfirm>
                </li>
              ))}
            </ul>
          )}

          {/* Passkey capability notice + browser fallback */}
          <div className="mfa-credential-item">
            <div>
              <Space size={6}>
                <Typography.Text strong>{t.mfaPasskeyTitle}</Typography.Text>
                <Tag color={passkeyInfo.supported ? 'green' : 'default'}>
                  {passkeyInfo.supported
                    ? t.mfaPasskeySupported
                    : passkeyInfo.reason === 'webview_origin'
                      ? 'WebView'
                      : 'Browser'}
                </Tag>
              </Space>
              <div style={{ fontSize: 12, color: 'var(--soha-text-secondary)', marginTop: 2 }}>
                {passkeyInfo.supported
                  ? t.mfaPasskeyDescription
                  : passkeyInfo.reason === 'webview_origin'
                    ? t.mfaPasskeyWebviewLimit
                    : t.mfaPasskeyUnavailableApi}
              </div>
            </div>
            <Button icon={<ExportOutlined />} onClick={openPasskeyInBrowser} size="small">
              {t.mfaPasskeyManageInBrowser}
            </Button>
          </div>
        </>
      ) : null}

      {/* One-time TOTP enrollment modal (secret is never persisted or logged) */}
      <Modal
        cancelText={t.mfaCancel}
        confirmLoading={verifyTotpMutation.isPending}
        okButtonProps={{ disabled: totpCode.trim().length < 6 }}
        okText={t.mfaTotpVerify}
        onCancel={() => {
          setTotpChallenge(null)
          setTotpCode('')
        }}
        onOk={() => verifyTotpMutation.mutate()}
        open={Boolean(totpChallenge)}
        title={t.mfaTotpEnroll}
      >
        <Space orientation="vertical" size={12} style={{ width: '100%' }}>
          <Alert showIcon title={t.mfaTotpSecretHint} type="info" />
          {totpSecret ? <div className="mfa-secret-box">{totpSecret}</div> : null}
          <Input
            aria-label={t.mfaTotpCodePlaceholder}
            autoComplete="one-time-code"
            inputMode="numeric"
            maxLength={12}
            onChange={(event) => setTotpCode(event.target.value)}
            placeholder={t.mfaTotpCodePlaceholder}
            value={totpCode}
          />
        </Space>
      </Modal>

      {/* One-time Recovery Codes modal */}
      <Modal
        footer={
          <Space>
            <Button icon={<CopyOutlined />} onClick={() => void copyRecoveryCodes()}>
              {t.mfaRecoveryCopy}
            </Button>
            <Button onClick={() => setRecoveryCodes(null)} type="primary">
              {t.mfaConfirm}
            </Button>
          </Space>
        }
        onCancel={() => setRecoveryCodes(null)}
        open={Boolean(recoveryCodes)}
        title={t.mfaRecoveryTitle}
      >
        <Alert
          description={t.mfaRecoveryWarning}
          showIcon
          title={t.mfaRecoveryOnceOnly}
          type="warning"
        />
        {recoveryCodes && recoveryCodes.length > 0 ? (
          <div className="mfa-recovery-grid">
            {recoveryCodes.map((code) => (
              <div className="mfa-recovery-code" key={code}>
                {code}
              </div>
            ))}
          </div>
        ) : (
          <Typography.Paragraph style={{ marginTop: 12 }} type="secondary">
            {t.mfaRecoveryEmpty}
          </Typography.Paragraph>
        )}
      </Modal>
    </section>
  )
}
