import { useEffect, useRef, useState } from 'react'
import {
  CloudServerOutlined,
  DownOutlined,
  LockOutlined,
  RightOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  ThunderboltFilled,
  UpOutlined,
  UserOutlined,
  WechatFilled,
} from '@ant-design/icons'
import { Alert, App, Button, Form, Input, Spin } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  ApiError,
  getAuthProviders,
  getBootstrap,
  getLoginOptions,
  loginWithPassword,
  loginWithProvider,
} from '@/api'
import { applyBranding, resolveBranding } from '@/branding'
import { WindowDragStrip } from '@/components/window-controls'
import { useText } from '@/i18n'
import {
  activateServerSwitch,
  checkServer,
  configureServer,
  getHostState,
  macNetworkService,
  prepareServerSwitch,
  resetServerConfiguration,
  retryHostedAllocation,
} from '@/native/host'
import { connectionMessage, readableError, recoverHostAfterSwitch } from '@/pages'
import { useAppStore } from '@/store'
import type { AuthProvider, ConnectionCheck } from '@/types'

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
        <section className="auth-panel connection-panel soha-solid-surface">
          <div className="auth-brand-row">
            <img alt="" aria-hidden="true" className="brand-mark" src="/logo.svg" />
            <strong>{text.appName}</strong>
          </div>
          <div className="auth-heading">
            <CloudServerOutlined className="connection-icon" />
            <h1>{text.connectTitle}</h1>
            <p>{text.connectDescription}</p>
          </div>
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
            <Button block htmlType="submit" loading={pending} type="primary">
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

function renderProviderIcon(provider: AuthProvider) {
  if (provider.type === 'feishu') {
    return <SendOutlined className="provider-icon is-feishu" />
  }
  if (provider.type === 'wecom') {
    return <WechatFilled className="provider-icon is-wecom" />
  }
  if (provider.type === 'dingtalk') {
    return <ThunderboltFilled className="provider-icon is-dingtalk" />
  }
  return <SafetyCertificateOutlined className="provider-icon is-sso" />
}

export function LoginPage() {
  const navigate = useNavigate()
  const { message } = App.useApp()
  const text = useText()
  const [pending, setPending] = useState(false)
  const [passwordExpanded, setPasswordExpanded] = useState(false)
  const [providerPending, setProviderPending] = useState<AuthProvider | null>(null)
  const authAttemptPending = useRef(false)
  const providerController = useRef<AbortController | null>(null)
  const host = useAppStore((state) => state.host)
  const connection = useAppStore((state) => state.connection)
  const setHost = useAppStore((state) => state.setHost)
  const setConnection = useAppStore((state) => state.setConnection)
  const commitSession = useAppStore((state) => state.commitSession)
  const hostedUnassigned =
    host?.configurationSource === 'hosted' &&
    host.hostedAllocation?.status !== 'resolved'
  const optionsQuery = useQuery({
    queryKey: ['auth', 'login-options', host?.serverUrl],
    queryFn: getLoginOptions,
    enabled: !hostedUnassigned,
  })
  const providersQuery = useQuery({
    queryKey: ['auth', 'providers', host?.serverUrl],
    queryFn: getAuthProviders,
    enabled: !hostedUnassigned,
  })
  const options = optionsQuery.data
  const providers = (providersQuery.data || []).filter(
    (provider) =>
      provider.enabled &&
      provider.type !== 'password' &&
      typeof provider.id === 'string' &&
      provider.id,
  )
  const passwordEnabled = options?.localPasswordLoginEnabled !== false
  const branding = resolveBranding(options?.branding, text.appName)

  useEffect(() => {
    if (options?.branding) applyBranding(options.branding)
  }, [options?.branding])

  useEffect(() => () => providerController.current?.abort(), [])

  const login = async (values: { login: string; password: string }) => {
    try {
      const session = await loginWithPassword(values.login, values.password)
      const bootstrap = await getBootstrap()
      commitSession(session, bootstrap)
      applyBranding(bootstrap.branding)
      navigate('/home', { replace: true })
    } catch (error) {
      const isCredentialError =
        error instanceof ApiError && (error.status === 401 || error.status === 403)
      message.error(
        isCredentialError ? text.loginFailed : readableError(error, text),
      )
    } finally {
      authAttemptPending.current = false
      setPending(false)
    }
  }

  const loginProvider = async (provider: AuthProvider) => {
    if (!provider.id || authAttemptPending.current) return
    authAttemptPending.current = true
    const controller = new AbortController()
    providerController.current = controller
    setProviderPending(provider)
    try {
      const session = await loginWithProvider(provider.id, controller.signal)
      const bootstrap = await getBootstrap()
      commitSession(session, bootstrap)
      applyBranding(bootstrap.branding)
      navigate('/home', { replace: true })
    } catch (error) {
      if (!controller.signal.aborted) message.error(readableError(error, text))
    } finally {
      if (providerController.current === controller) {
        providerController.current = null
        setProviderPending(null)
      }
      authAttemptPending.current = false
    }
  }

  const cancelProviderLogin = () => {
    providerController.current?.abort()
    providerController.current = null
    setProviderPending(null)
  }

  const { mutate: retryLoginAllocation, isPending: allocationPending } = useMutation({
    mutationFn: retryHostedAllocation,
    onSuccess: (nextHost) => {
      setHost(nextHost)
      if (nextHost.hostedAllocation?.status === 'resolved') {
        setConnection({ status: 'checking', serverUrl: nextHost.serverUrl })
      }
    },
    onError: (error) => message.error(readableError(error, text)),
  })

  useEffect(() => {
    if (hostedUnassigned && host?.hostedAllocation?.status === 'unassigned') {
      retryLoginAllocation()
    }
  }, [hostedUnassigned, host?.hostedAllocation?.status, retryLoginAllocation])

  const loginOptionsUnavailable = optionsQuery.isError || providersQuery.isError
  const loginConnectionStatus = hostedUnassigned
    ? 'unconfigured'
    : loginOptionsUnavailable
      ? 'offline'
      : connection?.status ?? 'checking'
  const connectionCopy =
    connection &&
    connection.status !== 'online' &&
    connection.status !== 'checking'
      ? connectionMessage(connection, text)
      : null

  return (
    <div className="auth-screen login-screen" data-platform={host?.app.platform}>
      <WindowDragStrip />
      <main className="auth-main login-main">
        <section className="auth-panel login-panel soha-solid-surface">
          <div className="auth-brand-row">
            {branding.loginLogoUrl ? (
              <img alt="" className="login-logo" src={branding.loginLogoUrl} />
            ) : (
              <>
                <img alt="" aria-hidden="true" className="brand-mark" src="/logo.svg" />
                <strong>{branding.appTitle}</strong>
              </>
            )}
          </div>
          <h1>{providerPending ? text.organizationLoginWaiting : text.loginTitle}</h1>
          <p>
            {providerPending
              ? providerPending.name
              : branding.slogan || text.loginDescription}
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
              disabled={pending || Boolean(providerPending)}
              onClick={() => navigate('/connect')}
              size="small"
              type="link"
            >
              {text.backToConnection}
            </Button>
          </div>
          {!hostedUnassigned && (connectionCopy || loginOptionsUnavailable) ? (
            <Alert
              action={
                <Button
                  onClick={() =>
                    void Promise.all([
                      optionsQuery.refetch(),
                      providersQuery.refetch(),
                    ])
                  }
                  size="small"
                >
                  {text.retry}
                </Button>
              }
              description={connectionCopy?.description || text.offlineHelp}
              showIcon
              title={connectionCopy?.title || text.offlineTitle}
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
          {providerPending ? (
            <div aria-live="polite" className="provider-waiting" role="status">
              <Spin size="large" />
              <span>{text.organizationLoginHelp}</span>
              <Button onClick={cancelProviderLogin}>{text.cancel}</Button>
            </div>
          ) : (
            <>
              {providers.length ? (
                <div
                  aria-label={text.organizationLogin}
                  className="provider-list"
                >
                  {providers.map((provider) => (
                    <Button
                      block
                      className={`provider-btn is-${provider.type || 'sso'}`}
                      disabled={pending}
                      key={provider.id}
                      onClick={() => void loginProvider(provider)}
                    >
                      <span className="provider-btn__content">
                        {renderProviderIcon(provider)}
                        <span className="provider-btn__label">{provider.name}</span>
                      </span>
                      <RightOutlined className="provider-btn__arrow" />
                    </Button>
                  ))}
                </div>
              ) : !hostedUnassigned && !loginOptionsUnavailable && passwordEnabled ? (
                <p className="provider-empty-hint">{text.noThirdPartyProviders}</p>
              ) : null}

              <div className="password-login-section">
                {!passwordEnabled ? (
                  <Alert showIcon title={text.passwordDisabled} type="info" />
                ) : (
                  <>
                    <Button
                      aria-expanded={passwordExpanded}
                      block
                      className="password-toggle-btn"
                      disabled={pending}
                      onClick={() => setPasswordExpanded((expanded) => !expanded)}
                      type="text"
                    >
                      <LockOutlined />
                      <span>
                        {passwordExpanded ? text.hidePasswordLogin : text.usePasswordLogin}
                      </span>
                      {passwordExpanded ? <UpOutlined /> : <DownOutlined />}
                    </Button>
                    {passwordExpanded ? (
                      <Form
                        className="password-login-form"
                        layout="vertical"
                        onFinish={login}
                        onFinishFailed={() => {
                          authAttemptPending.current = false
                          setPending(false)
                        }}
                        onSubmitCapture={(event) => {
                          if (authAttemptPending.current) {
                            event.preventDefault()
                            return
                          }
                          authAttemptPending.current = true
                          setPending(true)
                        }}
                        requiredMark={false}
                      >
                        <Form.Item
                          label={text.username}
                          name="login"
                          rules={[{ required: true, message: text.username }]}
                        >
                          <Input autoComplete="username" prefix={<UserOutlined />} />
                        </Form.Item>
                        <Form.Item
                          label={text.password}
                          name="password"
                          rules={[{ required: true, message: text.password }]}
                        >
                          <Input.Password
                            autoComplete="current-password"
                            prefix={<LockOutlined />}
                          />
                        </Form.Item>
                        <Button
                          block
                          htmlType="submit"
                          loading={pending}
                          type="primary"
                        >
                          {text.signIn}
                        </Button>
                      </Form>
                    ) : null}
                  </>
                )}
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  )
}
