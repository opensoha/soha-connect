import { useEffect, useState } from 'react'
import { FolderOpenOutlined } from '@ant-design/icons'
import { ConnectIcon } from '@/components/connect-icon'
import { ShortcutRecorder } from '@/components/shortcut-recorder'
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
  getHostGlobalShortcut,
  getUpdateStatus,
  installUpdate,
  openBrowserURL,
  openLogDirectory,
  prepareServerSwitch,
  retryHostedAllocation,
  setHostGlobalShortcut,
  type HostGlobalShortcutState,
} from '@/native/host'
import { DEFAULT_SHORTCUTS } from '@/shortcuts'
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
  const shortcuts = useAppStore((state) => state.shortcuts)
  const setThemeMode = useAppStore((state) => state.setThemeMode)
  const setLocale = useAppStore((state) => state.setLocale)
  const setPortalCardSize = useAppStore((state) => state.setPortalCardSize)
  const setShortcuts = useAppStore((state) => state.setShortcuts)
  const resetShortcuts = useAppStore((state) => state.resetShortcuts)
  const setHost = useAppStore((state) => state.setHost)
  const setConnection = useAppStore((state) => state.setConnection)
  const clearSession = useAppStore((state) => state.clearSession)
  const [globalShortcutState, setGlobalShortcutState] = useState<HostGlobalShortcutState | null>(null)
  const [shortcutError, setShortcutError] = useState<string | null>(null)
  const isMac = host?.app.platform === 'darwin'

  useEffect(() => {
    let active = true
    void getHostGlobalShortcut()
      .then((state) => {
        if (active) setGlobalShortcutState(state)
      })
      .catch(() => {
        if (active) setGlobalShortcutState(null)
      })
    return () => {
      active = false
    }
  }, [])

  const applyGlobalShortcut = async (nextAccelerator: string) => {
    setShortcutError(null)
    try {
      const nextState = await setHostGlobalShortcut(nextAccelerator)
      setGlobalShortcutState(nextState)
      setShortcuts({ toggleWindow: nextAccelerator })
    } catch {
      setShortcutError(text.shortcutConflict)
      message.error(text.shortcutConflict)
      void getHostGlobalShortcut()
        .then((state) => setGlobalShortcutState(state))
        .catch(() => undefined)
    }
  }

  const updateLocalShortcut = (field: 'commandPalette' | 'contextSearch', nextAccelerator: string) => {
    const otherField = field === 'commandPalette' ? 'contextSearch' : 'commandPalette'
    if (nextAccelerator && nextAccelerator === shortcuts[otherField]) {
      setShortcutError(text.shortcutSameConflict)
      message.warning(text.shortcutSameConflict)
      return
    }
    setShortcutError(null)
    setShortcuts({ [field]: nextAccelerator })
  }

  const handleResetShortcuts = async () => {
    setShortcutError(null)
    resetShortcuts()
    try {
      const nextState = await setHostGlobalShortcut(DEFAULT_SHORTCUTS.toggleWindow)
      setGlobalShortcutState(nextState)
    } catch {
      setShortcutError(text.shortcutConflict)
    }
  }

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
          <div className="settings-group-header">
            <div className="settings-group-label">{text.shortcuts}</div>
            <Button
              onClick={() => void handleResetShortcuts()}
              size="small"
              type="text"
            >
              {text.shortcutReset}
            </Button>
          </div>
          <section className="settings-section settings-group-card soha-elevated-surface">
            <SettingRow
              description={
                globalShortcutState && !globalShortcutState.supported
                  ? text.shortcutUnsupported
                  : text.shortcutToggleWindowDesc
              }
              label={text.shortcutToggleWindow}
            >
              <span className="shortcut-row-label">
                {globalShortcutState ? (
                  !globalShortcutState.supported ? (
                    <Tag>{text.shortcutDisabled}</Tag>
                  ) : globalShortcutState.registered ? (
                    <Tag color="green">{text.shortcutRegistered}</Tag>
                  ) : (
                    <Tag>{text.shortcutDisabled}</Tag>
                  )
                ) : null}
                <ShortcutRecorder
                  ariaLabel={text.shortcutToggleWindow}
                  disabled={Boolean(globalShortcutState && !globalShortcutState.supported)}
                  isMac={isMac}
                  onChange={(next) => applyGlobalShortcut(next)}
                  value={shortcuts.toggleWindow}
                />
              </span>
            </SettingRow>
            <SettingRow
              description={text.shortcutCommandPaletteDesc}
              label={text.shortcutCommandPalette}
            >
              <ShortcutRecorder
                ariaLabel={text.shortcutCommandPalette}
                isMac={isMac}
                onChange={(next) => updateLocalShortcut('commandPalette', next)}
                value={shortcuts.commandPalette}
              />
            </SettingRow>
            <SettingRow
              description={text.shortcutContextSearchDesc}
              label={text.shortcutContextSearch}
            >
              <ShortcutRecorder
                ariaLabel={text.shortcutContextSearch}
                isMac={isMac}
                onChange={(next) => updateLocalShortcut('contextSearch', next)}
                value={shortcuts.contextSearch}
              />
            </SettingRow>
            <SettingRow
              description={text.shortcutQuickNavDesc}
              label={text.shortcutQuickNav}
            >
              <Switch
                aria-label={text.shortcutQuickNav}
                checked={shortcuts.quickNavDigits}
                onChange={(checked) => setShortcuts({ quickNavDigits: checked })}
              />
            </SettingRow>
            {shortcutError ? (
              <Alert showIcon title={shortcutError} type="warning" />
            ) : null}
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
            <Button icon={<ConnectIcon name="activity" />} onClick={() => setDoctorOpen(true)}>
              {text.networkOpenDoctor}
            </Button>
          </SettingRow>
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
              icon={<ConnectIcon name="refresh-cw" />}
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
