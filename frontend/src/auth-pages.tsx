import { useEffect, useRef, useState } from 'react'
import {
  CloudServerOutlined,
  CopyOutlined,
  ReloadOutlined,
} from '@ant-design/icons'
import { Alert, App, Button, Form, Input, Spin } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  cancelDeviceLogin,
  getBootstrap,
  loginWithSohaWeb,
  pollDeviceLogin,
  startDeviceLogin,
  type DeviceLoginStart,
} from '@/api'
import { WindowDragStrip } from '@/components/window-controls'
import { useText } from '@/i18n'
import {
  activateServerSwitch,
  checkServer,
  configureServer,
  getHostState,
  macNetworkService,
  openBrowserURL,
  prepareServerSwitch,
  resetServerConfiguration,
  retryHostedAllocation,
} from '@/native/host'
import { connectionMessage, readableError, recoverHostAfterSwitch } from '@/pages'
import { useAppStore } from '@/store'
import type { ConnectionCheck } from '@/types'

export function MacNetworkAuthorization({
  allowDisable = false,
  showSetup = true,
}: {
  allowDisable?: boolean
  showSetup?: boolean
}) {
  const text = useText()
  const { message, modal } = App.useApp()
  const client = useQueryClient()
  const key = ['mac-network-service-authorization']
  const authorization = useQuery({
    queryKey: key,
    queryFn: () => macNetworkService('status'),
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: (query) =>
      query.state.data?.state === 'requires_approval' ? 5_000 : false,
  })
  const change = useMutation({
    mutationFn: (action: 'enable' | 'disable') => macNetworkService(action),
    onSuccess: (status) => {
      client.setQueryData(key, status)
    },
    onSettled: (_status, error, action) => {
      if (error) {
        if (action === 'disable') void message.error(text.networkMacServiceDisableFailed)
        void client.invalidateQueries({ queryKey: key })
      }
      void client.invalidateQueries({ queryKey: ['network-admission'] })
      void client.invalidateQueries({ queryKey: ['network-status'] })
      void client.invalidateQueries({ queryKey: ['endpoint-onboarding'] })
    },
  })
  const state = authorization.data?.state
  if (state === 'legacy' || (state === 'enabled' && !allowDisable)) return null
  if (!showSetup && state !== 'enabled' && state !== 'requires_approval') return null
  if (state === 'enabled') {
    return (
      <Button
        loading={change.isPending}
        onClick={() =>
          modal.confirm({
            title: text.networkMacServiceDisable,
            content: text.networkMacServiceDisablePrompt,
            okText: text.networkMacServiceDisable,
            cancelText: text.cancel,
            okButtonProps: { danger: true },
            autoFocusButton: 'cancel',
            onOk: () => change.mutateAsync('disable').catch(() => undefined),
          })
        }
        size="small"
      >
        {text.networkMacServiceDisable}
      </Button>
    )
  }
  const error = authorization.isError || change.isError
  if (authorization.isPending) return null
  const description = error
    ? text.networkServiceAuthorizationError
    : state === 'requires_approval'
      ? text.networkMacServiceApproval
      : state === 'not_registered'
        ? text.networkMacServiceOptIn
        : text.networkMacServiceInstall
  return (
    <Alert
      action={
        state === 'not_registered' || state === 'requires_approval' ? (
          <Button
            loading={change.isPending}
            onClick={() => change.mutate('enable')}
            size="small"
          >
            {text.networkMacServiceEnable}
          </Button>
        ) : undefined
      }
      title={<span role="status">{description}</span>}
      type={error ? 'warning' : 'info'}
    />
  )
}

export function ConnectionPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const text = useText()
  const [form] = Form.useForm<{ serverUrl: string }>()
  const [pending, setPending] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const host = useAppStore((state) => state.host)
  const connection = useAppStore((state) => state.connection)
  const session = useAppStore((state) => state.session)
  const setHost = useAppStore((state) => state.setHost)
  const setConnection = useAppStore((state) => state.setConnection)
  const clearSession = useAppStore((state) => state.clearSession)

  useEffect(() => {
    if (host) {
      form.setFieldValue('serverUrl', host.serverUrl)
      return
    }
    void getHostState()
      .then((state) => {
        setHost(state)
        form.setFieldValue('serverUrl', state.serverUrl)
      })
      .catch(() => setLocalError(text.offlineHelp))
  }, [form, host, setHost, text.offlineHelp])

  const connect = async ({ serverUrl }: { serverUrl: string }) => {
    let preparedConnection: ConnectionCheck | null = null
    setPending(true)
    setLocalError(null)
    setConnection({ status: 'checking', serverUrl })
    try {
      const checked = await checkServer(serverUrl)
      setConnection(checked)
      if (checked.code === 'invalid_server_url') return
      if (host && checked.serverUrl === host.serverUrl) {
        navigate(checked.status === 'online' ? '/' : '/login', { replace: true })
        return
      }
      if (checked.status !== 'online') {
        if (session) return
        const nextHost = await configureServer(checked.serverUrl)
        clearSession()
        queryClient.clear()
        setHost(nextHost)
        setConnection(checked)
        navigate('/login', { replace: true })
        return
      }
      await queryClient.cancelQueries()
      const prepared = await prepareServerSwitch(
        checked.serverUrl,
        session?.accessToken,
      )
      preparedConnection = prepared.connection
      clearSession()
      queryClient.clear()
      const nextHost = await activateServerSwitch(prepared.activationToken)
      setHost(nextHost)
      setConnection(prepared.connection)
      navigate('/login', { replace: true })
    } catch (error) {
      const activated = preparedConnection
        ? await recoverHostAfterSwitch(
            preparedConnection,
            setHost,
            setConnection,
          ).catch(() => false)
        : false
      if (activated) {
        navigate('/login', { replace: true })
      } else {
        setLocalError(readableError(error, text))
      }
    } finally {
      setPending(false)
    }
  }

  const restoreDefaultServer = async () => {
    setPending(true)
    setLocalError(null)
    try {
      const nextHost = await resetServerConfiguration()
      setHost(nextHost)
      setConnection({ status: 'unconfigured', serverUrl: nextHost.serverUrl })
      queryClient.clear()
      navigate('/login', { replace: true })
    } catch (error) {
      setLocalError(readableError(error, text))
    } finally {
      setPending(false)
    }
  }

  const connectionCopy =
    connection &&
    connection.status !== 'online' &&
    connection.status !== 'checking'
      ? connectionMessage(connection, text)
      : null

  return (
    <div className="auth-screen connection-screen" data-platform={host?.app.platform}>
      <WindowDragStrip />
      <main className="auth-main connection-main">
        <section className="auth-panel connection-panel">
          <div className="auth-brand-hero">
            <div className="auth-brand-tile">
              <CloudServerOutlined className="connection-icon" />
            </div>
            <strong className="auth-brand-kicker">{text.appName}</strong>
          </div>
          <h1>{text.connectTitle}</h1>
          <p className="auth-subtitle">{text.connectDescription}</p>
          {connectionCopy ? (
            <Alert
              description={connectionCopy.description}
              showIcon
              title={connectionCopy.title}
              type="warning"
            />
          ) : null}
          {localError ? <Alert showIcon title={localError} type="error" /> : null}
          <Form
            className="connection-form"
            form={form}
            layout="vertical"
            onFinish={connect}
            requiredMark={false}
          >
            <Form.Item
              label={text.serverAddress}
              name="serverUrl"
              rules={[{ required: true, message: text.invalidAddress }]}
            >
              <Input
                autoCapitalize="none"
                autoComplete="url"
                autoCorrect="off"
                disabled={host?.managedByEnvironment}
                placeholder="https://cloud.opensoha.com"
                spellCheck={false}
              />
            </Form.Item>
            {host?.managedByEnvironment ? (
              <p className="field-note">{text.managedAddress}</p>
            ) : null}
            <Button
              block
              className="soha-login-primary-btn"
              htmlType="submit"
              loading={pending}
              type="primary"
            >
              {connection && connection.status !== 'unconfigured'
                ? text.retry
                : text.connect}
            </Button>
          </Form>
          {!session &&
          !host?.managedByEnvironment &&
          host?.configurationSource === 'saved' ? (
            <Button
              block
              className="auth-secondary-btn"
              disabled={pending}
              onClick={() => void restoreDefaultServer()}
            >
              {text.restoreDefaultServer}
            </Button>
          ) : null}
        </section>
      </main>
    </div>
  )
}

export function LoginPage() {
  const navigate = useNavigate()
  const { message } = App.useApp()
  const text = useText()
  const [pkcePending, setPkcePending] = useState(false)
  const [deviceWaiting, setDeviceWaiting] = useState<DeviceLoginStart | null>(null)
  const [deviceStarting, setDeviceStarting] = useState(false)
  const [retryingConnection, setRetryingConnection] = useState(false)
  const pkceController = useRef<AbortController | null>(null)
  const deviceBootstrapController = useRef<AbortController | null>(null)
  const deviceCancellation = useRef<Promise<void> | null>(null)
  const devicePollTimer = useRef<number | null>(null)
  const devicePollToken = useRef(0)
  const activeDeviceGrantRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const host = useAppStore((state) => state.host)
  const connection = useAppStore((state) => state.connection)
  const setHost = useAppStore((state) => state.setHost)
  const setConnection = useAppStore((state) => state.setConnection)
  const commitSession = useAppStore((state) => state.commitSession)
  const hostedUnassigned =
    host?.configurationSource === 'hosted' &&
    host.hostedAllocation?.status !== 'resolved'
  const stopDevicePolling = () => {
    devicePollToken.current += 1
    deviceBootstrapController.current?.abort()
    deviceBootstrapController.current = null
    if (devicePollTimer.current !== null) {
      window.clearTimeout(devicePollTimer.current)
      devicePollTimer.current = null
    }
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      pkceController.current?.abort()
      stopDevicePolling()
      if (activeDeviceGrantRef.current && !deviceCancellation.current) {
        const grantId = activeDeviceGrantRef.current
        activeDeviceGrantRef.current = null
        void cancelDeviceLogin(grantId).catch(() => undefined)
      }
    }
  }, [])

  const loginSohaWeb = async () => {
    if (pkceController.current || deviceWaiting || deviceStarting) return
    const controller = new AbortController()
    pkceController.current = controller
    setPkcePending(true)
    try {
      const session = await loginWithSohaWeb(controller.signal)
      if (!mountedRef.current || controller.signal.aborted) return
      const bootstrap = await getBootstrap({ accessToken: session.accessToken, signal: controller.signal })
      if (!mountedRef.current || controller.signal.aborted) return
      commitSession(session, bootstrap)
      navigate('/home', { replace: true })
    } catch (error) {
      if (mountedRef.current && !controller.signal.aborted) {
        message.error(readableError(error, text))
      }
    } finally {
      if (pkceController.current === controller) {
        pkceController.current = null
        if (mountedRef.current) {
          setPkcePending(false)
        }
      }
    }
  }

  const cancelPkceLogin = () => {
    pkceController.current?.abort()
    pkceController.current = null
    setPkcePending(false)
  }

  const scheduleDevicePoll = (grant: DeviceLoginStart, token: number, delayMs: number) => {
    if (!mountedRef.current || devicePollToken.current !== token) return
    devicePollTimer.current = window.setTimeout(() => {
      void (async () => {
        if (deviceCancellation.current) await deviceCancellation.current
        if (!mountedRef.current || devicePollToken.current !== token) return
        try {
          const result = await pollDeviceLogin(grant.grantId).finally(() => deviceCancellation.current)
          if (!mountedRef.current || devicePollToken.current !== token) return
          if (result.status === 'authenticated') {
            activeDeviceGrantRef.current = null
            setDeviceStarting(true)
            const controller = new AbortController()
            deviceBootstrapController.current = controller
            const bootstrap = await getBootstrap({ accessToken: result.session.accessToken, signal: controller.signal })
            if (!mountedRef.current || devicePollToken.current !== token) return
            deviceBootstrapController.current = null
            stopDevicePolling()
            setDeviceStarting(false)
            setDeviceWaiting(null)
            commitSession(result.session, bootstrap)
            navigate('/home', { replace: true })
            return
          }
          if (result.status === 'error') {
            activeDeviceGrantRef.current = null
            stopDevicePolling()
            setDeviceWaiting(null)
            let errMsg = result.message || text.loginFailed
            switch (result.code) {
              case 'expired_token':
                errMsg = text.deviceCodeExpired
                break
              case 'device_authorization_denied':
                errMsg = text.deviceCodeDenied
                break
              case 'device_authorization_cancelled':
              case 'device_authorization_closed':
              case 'device_already_claimed':
                errMsg = text.deviceCodeClosed
                break
            }
            message.error(errMsg)
            return
          }
          const nextDelay = Math.max(result.retryAfter || grant.interval || 2, 1) * 1000
          scheduleDevicePoll(grant, token, nextDelay)
        } catch (error) {
          if (!mountedRef.current || devicePollToken.current !== token) return
          activeDeviceGrantRef.current = null
          stopDevicePolling()
          setDeviceStarting(false)
          setDeviceWaiting(null)
          message.error(readableError(error, text))
        }
      })()
    }, delayMs)
  }

  const startDeviceCodeLogin = async () => {
    if (deviceStarting || deviceWaiting) return
    if (pkceController.current) {
      cancelPkceLogin()
    }
    setDeviceStarting(true)
    try {
      const started = await startDeviceLogin()
      if (!mountedRef.current) {
        void cancelDeviceLogin(started.grantId).catch(() => undefined)
        return
      }
      activeDeviceGrantRef.current = started.grantId
      setDeviceWaiting(started)
      const token = devicePollToken.current + 1
      devicePollToken.current = token
      const initialDelay = Math.max(started.interval || 2, 1) * 1000
      scheduleDevicePoll(started, token, initialDelay)
    } catch (error) {
      if (mountedRef.current) {
        message.error(readableError(error, text))
      }
    } finally {
      if (mountedRef.current) {
        setDeviceStarting(false)
      }
    }
  }

  const cancelDeviceCodeLogin = () => {
    const grantId = activeDeviceGrantRef.current
    if (!grantId || deviceCancellation.current) return
    setDeviceStarting(true)
    const cancellation = cancelDeviceLogin(grantId)
      .then(({ ok }) => {
        if (!ok || !mountedRef.current || activeDeviceGrantRef.current !== grantId) return
        activeDeviceGrantRef.current = null
        stopDevicePolling()
        setDeviceWaiting(null)
      })
      .catch((error) => {
        if (mountedRef.current) message.error(readableError(error, text))
      })
      .finally(() => {
        deviceCancellation.current = null
        if (mountedRef.current) setDeviceStarting(false)
      })
    deviceCancellation.current = cancellation
  }

  const copyVerificationLink = async () => {
    if (!deviceWaiting?.verificationUri) return
    try {
      await navigator.clipboard.writeText(deviceWaiting.verificationUri)
      message.success(text.verificationLinkCopied)
    } catch {
      message.info(deviceWaiting.verificationUri)
    }
  }

  const retryServerConnection = async (serverUrl = host?.serverUrl) => {
    if (!serverUrl || retryingConnection) return
    setRetryingConnection(true)
    setConnection({ status: 'checking', serverUrl })
    try {
      const checked = await checkServer(serverUrl)
      if (mountedRef.current) {
        setConnection(checked)
      }
    } catch {
      if (mountedRef.current) {
        setConnection({ status: 'offline', serverUrl, code: 'host_unavailable' })
      }
    } finally {
      if (mountedRef.current) {
        setRetryingConnection(false)
      }
    }
  }

  const { mutate: retryLoginAllocation, isPending: allocationPending } = useMutation({
    mutationFn: retryHostedAllocation,
    onSuccess: (nextHost) => {
      setHost(nextHost)
      if (nextHost.hostedAllocation?.status === 'resolved') {
        void retryServerConnection(nextHost.serverUrl)
      }
    },
    onError: (error) => message.error(readableError(error, text)),
  })

  useEffect(() => {
    if (hostedUnassigned && host?.hostedAllocation?.status === 'unassigned') {
      retryLoginAllocation()
    }
  }, [hostedUnassigned, host?.hostedAllocation?.status, retryLoginAllocation])

  const loginConnectionStatus = hostedUnassigned
    ? 'unconfigured'
    : connection?.status ?? 'checking'
  const connectionCopy =
    connection &&
    connection.status !== 'online' &&
    connection.status !== 'checking'
      ? connectionMessage(connection, text)
      : null
  const isWaiting = pkcePending || Boolean(deviceWaiting)

  return (
    <div className="auth-screen login-screen" data-platform={host?.app.platform}>
      <WindowDragStrip />
      <main className="auth-main login-main">
        <section className="auth-panel login-panel">
          <div className="auth-brand-hero">
            <div className="auth-brand-tile">
              <img
                alt=""
                aria-hidden="true"
                className="auth-brand-tile__mark"
                src="/logo.svg"
              />
            </div>
          </div>
          <h1>
            {pkcePending
              ? text.sohaWebLoginWaiting
              : deviceWaiting
                ? text.deviceCodeTitle
                : text.loginTitle}
          </h1>
          <p className="auth-subtitle">
            {pkcePending
              ? text.sohaWebLoginHelp
              : deviceWaiting
                ? text.deviceCodeHelp
                : text.loginDescription}
          </p>
          <div className={`login-server connection-indicator ${loginConnectionStatus}`}>
            <span className="login-server__endpoint">
              <i />
              <span className="login-server__url">
                {hostedUnassigned ? text.hostedAllocationUnassigned : host?.serverUrl}
              </span>
            </span>
            <Button
              className="login-server__action"
              disabled={isWaiting || deviceStarting}
              onClick={() => navigate('/connect')}
              size="small"
              type="link"
            >
              {text.backToConnection}
            </Button>
          </div>
          {!hostedUnassigned && connectionCopy ? (
            <Alert
              action={
                <Button
                  loading={retryingConnection}
                  onClick={() => void retryServerConnection()}
                  size="small"
                >
                  {text.retry}
                </Button>
              }
              description={connectionCopy.description}
              showIcon
              title={connectionCopy.title}
              type="warning"
            />
          ) : null}
          {hostedUnassigned ? (
            <Alert
              action={
                <Button
                  loading={allocationPending}
                  onClick={() => retryLoginAllocation()}
                  size="small"
                >
                  {text.hostedAllocationRetry}
                </Button>
              }
              description={text.hostedAllocationHelp}
              showIcon
              title={text.hostedAllocationFailed}
              type="warning"
            />
          ) : null}
          {host?.app.platform === 'darwin' ? (
            <MacNetworkAuthorization allowDisable showSetup={hostedUnassigned} />
          ) : null}
          {hostedUnassigned && host?.app.platform === 'linux' ? (
            <Alert title={text.networkLinuxServiceSetup} type="info" />
          ) : null}
          {pkcePending ? (
            <div aria-live="polite" className="provider-waiting" role="status">
              <Spin size="large" />
              <div className="waiting-actions">
                <Button onClick={() => void startDeviceCodeLogin()}>
                  {text.switchToDeviceCode}
                </Button>
                <Button onClick={cancelPkceLogin} type="text">
                  {text.cancel}
                </Button>
              </div>
            </div>
          ) : deviceWaiting ? (
            <div aria-live="polite" className="provider-waiting" role="status">
              <div className="device-code-card">
                <span className="device-code-value">{deviceWaiting.userCode}</span>
              </div>
              <div className="waiting-actions">
                <Button
                  icon={<CopyOutlined />}
                  onClick={() => void copyVerificationLink()}
                  size="small"
                >
                  {text.copyVerificationLink}
                </Button>
                <Button
                  icon={<ReloadOutlined />}
                  onClick={() => void openBrowserURL(deviceWaiting.verificationUri).catch(() => undefined)}
                  size="small"
                >
                  {text.reopenBrowser}
                </Button>
                <Button disabled={deviceStarting} onClick={cancelDeviceCodeLogin} size="small" type="text">
                  {text.cancel}
                </Button>
              </div>
            </div>
          ) : (
            <div className="auth-actions">
              <Button
                block
                className="soha-login-primary-btn"
                disabled={hostedUnassigned || deviceStarting}
                onClick={() => void loginSohaWeb()}
                type="primary"
              >
                {text.loginWithSoha}
              </Button>
              <Button
                block
                className="auth-fallback-btn"
                disabled={hostedUnassigned}
                loading={deviceStarting}
                onClick={() => void startDeviceCodeLogin()}
                type="text"
              >
                {text.useDeviceCodeLogin}
              </Button>
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
