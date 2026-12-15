import { useEffect, useState } from 'react'
import { FolderOpenOutlined, MedicineBoxOutlined, ReloadOutlined } from '@ant-design/icons'
import { Alert, App, Button, Descriptions, Drawer, Form, Input, Modal, Segmented, Space, Switch, Tag } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useText } from '@/i18n'
import { NetworkDoctorPanel } from '@/network-doctor'
import {
  activateServerSwitch,
  checkForUpdates,
  checkServer,
  configureServer,
  getNotificationCapability,
  getUpdateStatus,
  installUpdate,
  openBrowserURL,
  openLogDirectory,
  prepareServerSwitch,
  retryHostedAllocation,
} from '@/native/host'
import {
  updateNotificationPreferences,
  useNotificationPreferences,
} from '@/notification-preferences'
import { Page, SettingRow, connectionMessage, readableError, recoverHostAfterSwitch } from '@/pages'
import {
  type LocaleCode,
  type PortalCardSize,
  type ThemeMode,
  useAppStore,
} from '@/store'
import type { ConnectionCheck } from '@/types'

export function SettingsPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const queryClient = useQueryClient()
  const { message } = App.useApp()
  const text = useText()
  const [serverForm] = Form.useForm<{ serverUrl: string }>()
  const pendingServerURL = Form.useWatch('serverUrl', serverForm)
  const [serverModalOpen, setServerModalOpen] = useState(false)
  const [doctorOpen, setDoctorOpen] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const [serverActionPending, setServerActionPending] = useState(false)

  const host = useAppStore((state) => state.host)
  const session = useAppStore((state) => state.session)
  const themeMode = useAppStore((state) => state.themeMode)
  const locale = useAppStore((state) => state.locale)
  const portalCardSize = useAppStore((state) => state.portalCardSize)
  const setThemeMode = useAppStore((state) => state.setThemeMode)
  const setLocale = useAppStore((state) => state.setLocale)
  const setPortalCardSize = useAppStore((state) => state.setPortalCardSize)
  const setHost = useAppStore((state) => state.setHost)
  const setConnection = useAppStore((state) => state.setConnection)
  const clearSession = useAppStore((state) => state.clearSession)
  const notifPrefs = useNotificationPreferences()

  useEffect(() => {
    if (searchParams.get('doctor') !== '1') return
    setDoctorOpen(true)
    const next = new URLSearchParams(searchParams)
    next.delete('doctor')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  const updateQuery = useQuery({
    queryKey: ['update-status'],
    queryFn: getUpdateStatus,
    enabled: Boolean(host?.app.updateSupported),
    retry: false,
  })
  const notifCapQuery = useQuery({
    queryKey: ['host-notification-capability'],
    queryFn: getNotificationCapability,
    retry: false,
    staleTime: 60_000,
  })

  const updateMutation = useMutation({
    mutationFn: checkForUpdates,
    onSuccess: (result) => {
      queryClient.setQueryData(['update-status'], result)
      message.success(
        result.state === 'available' && result.availableVersion
          ? `${text.updateAvailable} ${result.availableVersion}`
          : text.upToDate,
      )
    },
    onError: (error) => message.error(readableError(error, text)),
  })
  const installMutation = useMutation({
    mutationFn: installUpdate,
    onSuccess: (result) => queryClient.setQueryData(['update-status'], result),
    onError: (error) => message.error(readableError(error, text)),
  })

  const openServerModal = () => {
    serverForm.setFieldValue('serverUrl', host?.serverUrl || '')
    setSwitchError(null)
    setServerModalOpen(true)
  }

  const switchServer = async () => {
    const { serverUrl } = await serverForm.validateFields()
    let preparedConnection: ConnectionCheck | null = null
    let sessionCleared = false
    setSwitching(true)
    setSwitchError(null)
    try {
      const checked = await checkServer(serverUrl)
      if (checked.code === 'invalid_server_url') {
        const copy = connectionMessage(checked, text)
        setSwitchError(`${copy.title}: ${copy.description}`)
        return
      }
      if (checked.status !== 'online') {
        const nextHost = await configureServer(checked.serverUrl)
        clearSession()
        queryClient.clear()
        setHost(nextHost)
        setConnection(checked)
        setServerModalOpen(false)
        navigate('/login', { replace: true })
        return
      }
      if (checked.serverUrl === host?.serverUrl) {
        setServerModalOpen(false)
        return
      }
      await queryClient.cancelQueries()
      const prepared = await prepareServerSwitch(checked.serverUrl, session?.accessToken)
      preparedConnection = prepared.connection
      clearSession()
      sessionCleared = true
      queryClient.clear()
      const nextHost = await activateServerSwitch(prepared.activationToken)
      setHost(nextHost)
      setConnection(prepared.connection)
      setServerModalOpen(false)
      navigate('/login', { replace: true })
    } catch (error) {
      const activated = preparedConnection
        ? await recoverHostAfterSwitch(preparedConnection, setHost, setConnection).catch(() => false)
        : false
      const errorMessage = readableError(error, text)
      if (sessionCleared) {
        if (!activated) message.error(errorMessage)
        navigate('/login', { replace: true })
      } else {
        setSwitchError(errorMessage)
      }
    } finally {
      setSwitching(false)
    }
  }

  const retryAllocation = async () => {
    setServerActionPending(true)
    try {
      const nextHost = await retryHostedAllocation()
      setHost(nextHost)
      setConnection({ status: 'checking', serverUrl: nextHost.serverUrl })
      if (nextHost.hostedAllocation?.status === 'resolved') {
        clearSession()
        queryClient.clear()
        navigate('/login', { replace: true })
      } else {
        message.error(text.hostedAllocationFailed)
      }
    } catch (error) {
      message.error(readableError(error, text))
    } finally {
      setServerActionPending(false)
    }
  }

  const app = host?.app
  const updateStatus = updateQuery.data
  const updateAvailable = updateStatus?.state === 'available' && updateStatus.availableVersion
  const updateSummary = !app?.updateSupported
    ? text.updateUnavailable
    : updateAvailable
      ? `${text.updateAvailable} ${updateStatus.availableVersion}`
      : updateStatus?.state === 'up-to-date'
        ? text.upToDate
        : updateStatus?.state === 'error'
          ? text.updateFailed
          : text.updateReady

  const notifCap = notifCapQuery.data

  return (
    <Page hideHeader title={text.settings}>
      <div className="settings-grouped-stack">
        <div className="settings-group">
          <div className="settings-group-label">{text.appearance}</div>
          <section className="settings-section settings-group-card soha-elevated-surface">
            <SettingRow label={text.theme}>
            <Segmented
              onChange={(value) => setThemeMode(value as ThemeMode)}
              options={[
                { label: text.themeSystem, value: 'system' },
                { label: text.themeLight, value: 'light' },
                { label: text.themeDark, value: 'dark' },
              ]}
              value={themeMode}
            />
          </SettingRow>
          <SettingRow label={text.language}>
            <Segmented
              onChange={(value) => setLocale(value as LocaleCode)}
              options={[
                { label: '简体中文', value: 'zh_CN' },
                { label: 'English', value: 'en_US' },
              ]}
              value={locale}
            />
          </SettingRow>
          <SettingRow label={text.portalCardSize}>
            <Segmented
              aria-label={text.portalCardSize}
              onChange={(value) => setPortalCardSize(value as PortalCardSize)}
              options={[
                { label: text.portalCardStandard, value: 'standard' },
                { label: text.portalCardCompact, value: 'compact' },
              ]}
              value={portalCardSize}
            />
          </SettingRow>
        </section>
        </div>

        <div className="settings-group">
          <div className="settings-group-label">{text.connection}</div>
          <section className="settings-section settings-group-card soha-elevated-surface">
            <SettingRow
            description={
              host?.configurationSource === 'hosted' &&
              host.hostedAllocation?.status !== 'resolved'
                ? text.hostedAllocationUnassigned
                : host?.serverUrl
            }
            label={text.currentServer}
          >
            {host?.managedByEnvironment ? (
              <Tag>{text.environmentManaged}</Tag>
            ) : (
              <Space wrap>
                <Button onClick={openServerModal}>{text.changeServer}</Button>
                {host?.configurationSource === 'hosted' &&
                host.hostedAllocation?.status !== 'resolved' ? (
                  <Button loading={serverActionPending} onClick={() => void retryAllocation()}>
                    {text.hostedAllocationRetry}
                  </Button>
                ) : null}
              </Space>
            )}
          </SettingRow>
          {host?.configurationSource === 'hosted' &&
          host.hostedAllocation?.status !== 'resolved' ? (
            <Alert description={text.hostedAllocationHelp} showIcon type="warning" />
          ) : null}
          <SettingRow
            description={text.networkDoctorSubtitle}
            label={text.networkDoctorTitle}
          >
            <Button icon={<MedicineBoxOutlined />} onClick={() => setDoctorOpen(true)}>
              {text.networkOpenDoctor}
            </Button>
          </SettingRow>
        </section>
        </div>

        <div className="settings-group">
          <div className="settings-group-label">{text.settingsSectionNotifications}</div>
          <section className="settings-section settings-group-card soha-elevated-surface">
            <SettingRow
            description={text.notificationsMasterDesc}
            label={text.notificationsMasterLabel}
          >
            <Switch
              aria-label={text.notificationsMasterLabel}
              checked={notifPrefs.enabled}
              onChange={(enabled) => updateNotificationPreferences({ enabled })}
            />
          </SettingRow>
          {notifPrefs.enabled ? (
            <>
              <SettingRow label={text.notificationsApprovals}>
                <Switch
                  aria-label={text.notificationsApprovals}
                  checked={notifPrefs.approvals}
                  onChange={(approvals) => updateNotificationPreferences({ approvals })}
                />
              </SettingRow>
              <SettingRow label={text.notificationsMesh}>
                <Switch
                  aria-label={text.notificationsMesh}
                  checked={notifPrefs.meshInquiries}
                  onChange={(meshInquiries) => updateNotificationPreferences({ meshInquiries })}
                />
              </SettingRow>
              <SettingRow label={text.notificationsDelegations}>
                <Switch
                  aria-label={text.notificationsDelegations}
                  checked={notifPrefs.delegations}
                  onChange={(delegations) => updateNotificationPreferences({ delegations })}
                />
              </SettingRow>
            </>
          ) : null}
          {notifCap ? (
            <Alert
              description={
                notifCap.supported
                  ? notifCap.platform === 'linux' && !notifCap.clickNavigationSupported
                    ? text.notificationsLinuxHint
                    : undefined
                  : notifCap.reason
              }
              showIcon
              title={
                notifCap.supported
                  ? text.notificationsStatusSupported
                  : text.notificationsStatusUnsupported
              }
              type={notifCap.supported ? 'info' : 'warning'}
            />
          ) : null}
        </section>
        </div>

        <div className="settings-group">
          <div className="settings-group-label">{text.about}</div>
          <section className="settings-section settings-group-card soha-elevated-surface">
            <Descriptions
            column={1}
            items={[
              { key: 'version', label: text.version, children: app?.version || '-' },
              {
                key: 'platform',
                label: text.platform,
                children: app ? `${app.platform} / ${app.arch}` : '-',
              },
              { key: 'logs', label: text.logDirectory, children: app?.logDirectory || '-' },
              { key: 'updates', label: text.updateStatus, children: updateSummary },
              {
                key: 'available-version',
                label: text.updateVersion,
                children: updateStatus?.availableVersion || '-',
              },
              {
                key: 'download-mode',
                label: text.updateMethod,
                children:
                  updateStatus?.downloadMode === 'delta'
                    ? text.deltaUpdate
                    : updateStatus?.downloadMode === 'full'
                      ? text.fullUpdate
                      : '-',
              },
              {
                key: 'last-checked',
                label: text.lastChecked,
                children: updateStatus?.lastCheckedAt || '-',
              },
            ]}
          />
          <Space wrap>
            <Button
              disabled={!app?.updateSupported || updateMutation.isPending}
              icon={<ReloadOutlined />}
              loading={updateMutation.isPending}
              onClick={() => updateMutation.mutate()}
            >
              {text.checkUpdates}
            </Button>
            {updateAvailable && updateStatus.installMode !== 'disabled' ? (
              <Button
                loading={installMutation.isPending}
                onClick={() => {
                  if (updateStatus.installMode === 'external') {
                    if (updateStatus.releaseURL) {
                      void openBrowserURL(updateStatus.releaseURL).catch((error) =>
                        message.error(readableError(error, text)),
                      )
                    }
                    return
                  }
                  if (updateStatus.installMode === 'self') installMutation.mutate()
                }}
                type="primary"
              >
                {updateStatus.installMode === 'external'
                  ? updateStatus.installerFormat
                    ? text.downloadUpdateInstaller
                    : text.openRelease
                  : text.installUpdate}
              </Button>
            ) : null}
            <Button
              icon={<FolderOpenOutlined />}
              onClick={() =>
                void openLogDirectory().catch((error) =>
                  message.error(readableError(error, text)),
                )
              }
            >
              {text.openLogs}
            </Button>
          </Space>
          </section>
        </div>
      </div>

      <Modal
        cancelText={text.cancel}
        confirmLoading={switching}
        destroyOnHidden
        mask={{ closable: false }}
        okText={text.changeServer}
        onCancel={() => setServerModalOpen(false)}
        onOk={() => void switchServer()}
        open={serverModalOpen}
        title={text.changeServer}
      >
        <Descriptions
          className="server-switch-addresses"
          column={1}
          items={[
            { key: 'current', label: text.currentServer, children: host?.serverUrl || '-' },
            { key: 'next', label: text.newServer, children: pendingServerURL || '-' },
          ]}
          size="small"
        />
        <Alert description={text.changeServerWarning} showIcon type="warning" />
        <Form form={serverForm} layout="vertical" requiredMark={false}>
          <Form.Item
            label={text.serverAddress}
            name="serverUrl"
            rules={[{ required: true, message: text.invalidAddress }]}
          >
            <Input
              autoCapitalize="none"
              autoComplete="url"
              autoCorrect="off"
              spellCheck={false}
            />
          </Form.Item>
        </Form>
        {switchError ? <Alert showIcon title={switchError} type="error" /> : null}
      </Modal>

      <Drawer
        onClose={() => setDoctorOpen(false)}
        open={doctorOpen}
        placement="right"
        size="min(560px, 100vw)"
        title={text.networkDoctorTitle}
      >
        <NetworkDoctorPanel />
      </Drawer>
    </Page>
  )
}
