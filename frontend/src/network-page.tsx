import { type ReactNode } from 'react'
import {
  ApiOutlined,
  WifiOutlined,
} from '@ant-design/icons'
import { Alert, App, Button, Descriptions, Form, Input, Segmented, Select, Space, Tag } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, useOutletContext, useSearchParams } from 'react-router-dom'
import { AdmissionPanel } from '@/admission-panel'
import { getNetworkAdmissionChoices } from '@/api'
import { MacNetworkAuthorization } from '@/auth-pages'
import { useText } from '@/i18n'
import { networkChoiceScope } from '@/network-choice-preferences'
import {
  type EndpointOnboardingStatus,
  clearMihomoApp,
  configureMihomoApp,
  getMihomoAppStatus,
  getNetworkLinkStatus,
  getNetworkStatus,
  refreshMihomoApp,
  selectMihomoApp,
} from '@/native/host'
import { Page, readableError } from '@/pages'
import { ProxyWorkbenchPanel } from '@/proxy/workbench'
import { useAppStore } from '@/store'
import { ManagedVPNPanel } from '@/vpn-panel'

type NetworkConnectionMedium = 'wifi' | 'wired'

type EndpointOnboardingControls = {
  status?: EndpointOnboardingStatus
  working: boolean
  retry: () => Promise<unknown>
  change: (action: 'remove' | 'restart') => Promise<EndpointOnboardingStatus>
}

function NetworkSurfaceShell({
  title,
  headerSlot,
  children,
}: {
  title: string
  headerSlot?: ReactNode
  children: (service: ReturnType<typeof useNetworkServiceQuery>, notice: ReactNode) => ReactNode
}) {
  const text = useText()
  const { modal } = App.useApp()
  const onboarding = useOutletContext<EndpointOnboardingControls | null>()
  const host = useAppStore((state) => state.host)
  const platform = host?.app.platform
  const managedPlatform = platform === 'windows' || platform === 'darwin' || platform === 'linux'

  const service = useNetworkServiceQuery(managedPlatform)

  const enrollment = onboarding?.status
  const enrollmentState = enrollment?.state
  const recovery =
    service.data?.diagnostic === 'endpoint_credentials_recovery_required' ||
    enrollmentState === 'recovery_required'
  const pending = enrollmentState === 'pending'
  const conflict = enrollmentState === 'conflict'
  const revoked = enrollmentState === 'revoked'
  const removed = enrollmentState === 'removed'
  const offline = enrollmentState === 'offline'
  const reject = enrollmentState === 'rejected' || enrollmentState === 'expired'
  const canRemove =
    pending ||
    recovery ||
    enrollmentState === 'expired' ||
    enrollment?.code === 'endpoint_onboarding_session_changed'
  const failed = conflict || revoked || offline || reject || recovery
  const blocked = conflict || revoked || removed || recovery

  const changeEnrollment = (action: 'remove' | 'restart') => {
    if (action === 'restart') return onboarding?.change(action)
    modal.confirm({
      title: text.networkOnboardingRemove,
      content: text.networkOnboardingRemovePrompt,
      okText: text.networkOnboardingRemove,
      okButtonProps: { danger: true },
      onOk: () => onboarding?.change(action),
    })
  }

  const enrollmentNote = recovery
    ? text.networkOnboardingRecovery
    : conflict
      ? text.networkOnboardingOwnerConflict
      : revoked
        ? text.networkOnboardingRevoked
        : removed
          ? text.networkOnboardingRemoved
          : offline
            ? text.networkOnboardingOffline
            : enrollment?.code === 'endpoint_onboarding_device_limit'
              ? text.networkOnboardingLimit
              : reject
                ? text.networkOnboardingRejected
                : pending
                  ? text.networkOnboardingPending
                  : onboarding?.working
                    ? text.networkOnboardingWorking
                    : text.networkAwaitingEnrollmentHint

  const localNotice = managedPlatform ? (
    service.data?.state === 'awaiting_enrollment' || blocked ? (
      <Alert
        action={
          onboarding && (failed || pending || removed) ? (
            <Space wrap>
              <Button
                loading={onboarding.working}
                onClick={() => {
                  if (removed || recovery || revoked || enrollmentState === 'expired') {
                    void changeEnrollment('restart')
                  } else {
                    void onboarding.retry()
                  }
                }}
                size="small"
              >
                {removed || recovery || revoked || enrollmentState === 'expired'
                  ? text.networkOnboardingRestart
                  : text.retry}
              </Button>
              {canRemove ? (
                <Button
                  disabled={onboarding.working}
                  onClick={() => changeEnrollment('remove')}
                  size="small"
                >
                  {text.networkOnboardingRemove}
                </Button>
              ) : null}
            </Space>
          ) : undefined
        }
        description={<span role="status">{enrollmentNote}</span>}
        showIcon
        title={text.networkAwaitingEnrollment}
        type={failed ? 'warning' : 'info'}
      />
    ) : service.isError && platform !== 'darwin' ? (
      <Alert
        action={
          <Button loading={service.isFetching} onClick={() => service.refetch()} size="small">
            {text.retry}
          </Button>
        }
        description={platform === 'linux' ? text.networkLinuxServiceSetup : text.networkServiceRepair}
        showIcon
        title={text.networkServiceStopped}
        type="warning"
      />
    ) : null
  ) : null

  return (
    <Page className="network-page" hideHeader title={title}>
      <div className="network-hub">
        {headerSlot}

        {platform === 'darwin' ? <MacNetworkAuthorization allowDisable /> : null}

        {children(service, localNotice)}

        {!localNotice && managedPlatform && offline ? (
          <Alert title={<span role="status">{text.networkOnboardingOffline}</span>} type="warning" showIcon />
        ) : null}
      </div>
    </Page>
  )
}

function useNetworkServiceQuery(enabled: boolean) {
  return useQuery({
    queryKey: ['network-status'],
    queryFn: getNetworkStatus,
    enabled,
    retry: false,
    refetchInterval: 5_000,
  })
}

export function NetworkPage() {
  const text = useText()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTab = searchParams.get('tab')

  if (requestedTab === 'vpn') {
    return <Navigate replace to="/vpn" />
  }
  if (requestedTab === 'proxy') {
    return <Navigate replace to="/proxy" />
  }

  const medium: NetworkConnectionMedium = requestedTab === 'wired' ? 'wired' : 'wifi'
  const tabOptions = [
    { label: text.networkWifi, value: 'wifi', icon: <WifiOutlined /> },
    { label: text.networkWired, value: 'wired', icon: <ApiOutlined /> },
  ]

  return (
    <NetworkSurfaceShell
      headerSlot={
        <div className="network-hub-header">
          <Segmented
            aria-label={text.network}
            className="network-mode-segmented"
            onChange={(value) => setSearchParams(value === 'wifi' ? {} : { tab: String(value) })}
            options={tabOptions}
            value={medium}
          />
        </div>
      }
      title={text.navNetwork}
    >
      {(_, notice) => <NetworkAdmissionView medium={medium} notice={notice} />}
    </NetworkSurfaceShell>
  )
}

export function VPNPage() {
  const text = useText()
  return (
    <NetworkSurfaceShell title={text.navVPN}>
      {(service, notice) => notice ?? (
        <section className="network-connection-panel vpn-panel">
          {service.isError ? (
            <Alert
              action={
                <Button loading={service.isFetching} onClick={() => service.refetch()} size="small">
                  {text.retry}
                </Button>
              }
              description={readableError(service.error, text)}
              showIcon
              title={text.networkServiceUnavailable}
              type="warning"
            />
          ) : null}
          <ManagedVPNPanel />
        </section>
      )}
    </NetworkSurfaceShell>
  )
}

export function ProxyPage() {
  const text = useText()
  return (
    <NetworkSurfaceShell title={text.navProxy}>
      {(_, notice) => notice ?? <ProxyTabContent />}
    </NetworkSurfaceShell>
  )
}

function ProxyTabContent() {
  const text = useText()
  const queryClient = useQueryClient()
  const { message } = App.useApp()
  const [mihomoForm] = Form.useForm<{ subscriptionUrl: string }>()
  const host = useAppStore((state) => state.host)
  const platform = host?.app.platform
  const supported = platform === 'windows' || platform === 'darwin' || platform === 'linux'

  const networkQuery = useQuery({
    queryKey: ['network-status'],
    queryFn: getNetworkStatus,
    enabled: supported,
    refetchInterval: 10_000,
    retry: false,
  })
  const networkStatus = networkQuery.data
  const mihomoQuery = useQuery({
    queryKey: ['mihomo-app-status'],
    queryFn: getMihomoAppStatus,
    enabled: supported && networkStatus?.mihomoMode === 'app_subscription',
    refetchInterval: 10_000,
    retry: false,
  })
  const updateSubscription = (result: Awaited<ReturnType<typeof getMihomoAppStatus>>) => {
    queryClient.setQueryData(['mihomo-app-status'], result)
    void queryClient.invalidateQueries({ queryKey: ['proxy-workbench'] })
  }
  const configureMihomoMutation = useMutation({
    mutationFn: ({ subscriptionUrl }: { subscriptionUrl: string }) =>
      configureMihomoApp(subscriptionUrl),
    onSuccess: (result) => {
      updateSubscription(result)
      message.success(text.networkMihomoSaved)
    },
    onError: (error) => message.error(readableError(error, text)),
    onSettled: () => mihomoForm.resetFields(),
  })
  const selectMihomoMutation = useMutation({
    mutationFn: selectMihomoApp,
    onSuccess: updateSubscription,
    onError: (error) => message.error(readableError(error, text)),
  })
  const refreshMihomoMutation = useMutation({
    mutationFn: refreshMihomoApp,
    onSuccess: updateSubscription,
    onError: (error) => message.error(readableError(error, text)),
  })
  const clearMihomoMutation = useMutation({
    mutationFn: clearMihomoApp,
    onSuccess: (result) => {
      updateSubscription(result)
      message.success(text.networkMihomoCleared)
    },
    onError: (error) => message.error(readableError(error, text)),
  })

  const networkStatusText =
    networkStatus?.state === 'connected'
      ? text.networkConnected
      : networkStatus?.state === 'connecting'
        ? text.networkConnecting
        : networkStatus?.state === 'degraded'
          ? text.networkDegraded
          : text.networkDisconnected

  const networkModeText =
    networkStatus?.mode === 'external_vpn_ztna'
      ? text.networkModeVPNZTNA
      : networkStatus?.mode === 'internal_ztna'
        ? text.networkModeInternalZTNA
        : networkStatus?.mode === 'external_direct_ztna'
          ? text.networkModeDirectZTNA
          : networkStatus?.mode === 'external_vpn'
            ? text.networkModeVPN
            : '-'

  const networkMihomoText =
    networkStatus?.mihomoMode === 'managed_follow'
      ? `${text.networkMihomoManaged} · ${networkStatus.mihomoProfileId} · r${networkStatus.mihomoProfileRevision}`
      : networkStatus?.mihomoMode === 'app_subscription'
        ? `${text.networkMihomoApp} · ${networkStatus.mihomoProfileId} · r${networkStatus.mihomoProfileRevision}`
        : '-'

  return (
    <div className="network-proxy-stack">
      <ProxyWorkbenchPanel />
      {supported && (platform === 'windows' || networkStatus?.mihomoMode === 'app_subscription') && (
        <details className="network-disclosure">
          <summary>{text.networkProxySubscription}</summary>
          <div className="network-disclosure-body">
            {networkQuery.isError ? (
              <Alert
                action={
                  <Button loading={networkQuery.isFetching} onClick={() => networkQuery.refetch()} size="small">
                    {text.retry}
                  </Button>
                }
                description={readableError(networkQuery.error, text)}
                showIcon
                title={text.networkServiceUnavailable}
                type="warning"
              />
            ) : (
              <>
                <Descriptions
                  column={1}
                  items={[
                    {
                      key: 'status',
                      label: text.networkStatus,
                      children: (
                        <Tag
                          color={
                            networkStatus?.state === 'connected'
                              ? 'success'
                              : networkStatus?.state === 'degraded'
                                ? 'error'
                                : undefined
                          }
                        >
                          {networkQuery.isPending ? text.checking : networkStatusText}
                        </Tag>
                      ),
                    },
                    { key: 'site', label: text.networkSite, children: networkStatus?.siteId || '-' },
                    { key: 'space', label: text.networkSpace, children: networkStatus?.networkSpaceId || '-' },
                    { key: 'gateway', label: text.networkGateway, children: networkStatus?.gatewayId || '-' },
                    { key: 'mode', label: text.networkMode, children: networkModeText },
                    { key: 'resources', label: text.networkResources, children: networkStatus?.resourceIds?.join(', ') || '-' },
                    { key: 'mihomo', label: text.networkMihomo, children: networkMihomoText },
                    { key: 'proxy-policy', label: text.networkMihomoPolicyVersion, children: networkStatus?.mihomoPolicyVersion || '-' },
                    { key: 'proxy-coverage', label: text.networkProxyCoverage, children: text.networkProxyCoverageDescription },
                    { key: 'valid-until', label: text.networkValidUntil, children: networkStatus?.validUntil || '-' },
                    { key: 'session-valid-until', label: text.networkSessionValidUntil, children: networkStatus?.sessionValidUntil || '-' },
                    { key: 'diagnostic', label: text.networkDiagnostic, children: networkStatus?.diagnostic || '-' },
                  ]}
                  size="small"
                />
                {networkStatus?.mihomoMode === 'app_subscription' ? (
                  <div className="settings-subsection">
                    {mihomoQuery.isError ? (
                      <Alert description={readableError(mihomoQuery.error, text)} showIcon type="warning" />
                    ) : (
                      <Descriptions
                        column={1}
                        items={[
                          {
                            key: 'configured',
                            label: text.networkMihomoApp,
                            children: mihomoQuery.data?.configured
                              ? text.networkMihomoConfigured
                              : text.networkMihomoNotConfigured,
                          },
                          {
                            key: 'node',
                            label: text.networkMihomoNode,
                            children: mihomoQuery.data?.selectedProxy || '-',
                          },
                        ]}
                        size="small"
                      />
                    )}
                    <Form
                      form={mihomoForm}
                      layout="vertical"
                      onFinish={(input) => configureMihomoMutation.mutate(input)}
                      requiredMark={false}
                    >
                      <Form.Item
                        label={text.networkMihomoSubscription}
                        name="subscriptionUrl"
                        rules={[
                          { required: true, message: text.networkMihomoSubscriptionRequired },
                          { pattern: /^https:\/\//, message: text.networkMihomoSubscriptionRequired },
                        ]}
                      >
                        <Input.Password autoCapitalize="none" autoComplete="off" spellCheck={false} />
                      </Form.Item>
                      <Space wrap>
                        <Button htmlType="submit" loading={configureMihomoMutation.isPending} type="primary">
                          {text.networkMihomoConfigure}
                        </Button>
                        <Select
                          aria-label={text.networkMihomoNode}
                          disabled={!mihomoQuery.data?.configured}
                          loading={mihomoQuery.isPending || selectMihomoMutation.isPending}
                          onChange={(value) => selectMihomoMutation.mutate(value)}
                          options={(mihomoQuery.data?.proxies || []).map((proxy) => ({
                            label: proxy,
                            value: proxy,
                          }))}
                          showSearch
                          value={mihomoQuery.data?.selectedProxy}
                        />
                        <Button
                          disabled={!mihomoQuery.data?.configured}
                          loading={refreshMihomoMutation.isPending}
                          onClick={() => refreshMihomoMutation.mutate()}
                        >
                          {text.networkMihomoRefresh}
                        </Button>
                        <Button
                          danger
                          disabled={!mihomoQuery.data?.configured}
                          loading={clearMihomoMutation.isPending}
                          onClick={() => clearMihomoMutation.mutate()}
                        >
                          {text.networkMihomoClear}
                        </Button>
                      </Space>
                    </Form>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </details>
      )}
    </div>
  )
}

function NetworkAdmissionView({ medium, notice }: {
  medium: NetworkConnectionMedium
  notice: ReactNode
}) {
  const text = useText()
  const host = useAppStore((state) => state.host)
  const userId = useAppStore((state) => state.session?.user.userId ?? state.bootstrap?.currentUser.userId ?? '')
  const deviceId = host?.app.deviceId || ''
  const scope = networkChoiceScope(host?.serverUrl || '', deviceId, userId)
  const optionsQuery = useQuery({
    queryKey: ['network-connection-options', scope],
    queryFn: () => getNetworkAdmissionChoices(deviceId),
    enabled: !notice && Boolean(deviceId),
    retry: 1,
    refetchInterval: 10_000,
  })
  const linkQuery = useQuery({
    queryKey: ['native-network-link'],
    queryFn: getNetworkLinkStatus,
    refetchInterval: 10_000,
    retry: false,
  })
  const linkStatus = linkQuery.isSuccess ? linkQuery.data : undefined
  const linkKnown = Boolean(linkStatus?.known || linkStatus?.connected || linkStatus?.demo)
  const activeLink = linkStatus?.connected && linkStatus.medium === medium ? linkStatus : null
  const linkState = activeLink
    ? text.networkConnected
    : !linkKnown
      ? text.networkLinkUnknown
      : !linkStatus?.connected
        ? text.networkDisconnected
        : linkStatus.medium === 'wifi'
          ? text.networkLinkActiveWifi
          : linkStatus.medium === 'wired'
            ? text.networkLinkActiveWired
            : text.networkLinkMediumUnknown

  return (
    <section
      aria-label={medium === 'wifi' ? text.networkWifi : text.networkWired}
      className="network-connection-panel"
    >
      {!notice && optionsQuery.isError ? (
        <Alert
          action={
            <Button onClick={() => optionsQuery.refetch()} size="small">
              {text.retry}
            </Button>
          }
          description={readableError(optionsQuery.error, text)}
          showIcon
          title={text.networkOptionsLoadFailed}
          type="warning"
        />
      ) : null}
      <AdmissionPanel
        bootstrapNetworks={optionsQuery.data?.bootstrapNetworks || []}
        enabled={!notice && ['windows', 'darwin', 'linux'].includes(host?.app.platform ?? '')}
        hasHealthyLink={linkStatus?.connected === true}
        key={scope}
        link={activeLink}
        linkKnownDisconnected={linkKnown && linkStatus?.connected === false}
        linkState={linkState}
        medium={medium}
        notice={notice}
        options={optionsQuery.data?.items || []}
        optionsStatus={optionsQuery.isPending ? 'loading' : optionsQuery.isError ? 'error' : 'ready'}
        scope={scope}
        wiredConnectSupported={host?.app.platform === 'windows' || host?.app.platform === 'linux'}
      />
    </section>
  )
}
