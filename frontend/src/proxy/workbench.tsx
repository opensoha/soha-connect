import { useRef, useState, type ReactNode } from 'react'
import {
  ArrowDownOutlined, ArrowUpOutlined, BranchesOutlined, DashboardOutlined,
  PlayCircleOutlined, PoweroffOutlined, ReloadOutlined,
} from '@ant-design/icons'
import { Alert, Button, Descriptions, Empty, Popconfirm, Radio, Select, Skeleton, Space, Tabs, Tag } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNetworkText } from '@/i18n/network-i18n'
import { proxyAction, proxyRules, proxyStatus } from '@/native/host'
import { useAppStore } from '@/store'
import type { ProxyAction, ProxyRule, ProxyWorkbench } from '@/types'
import { InterceptionPanel } from './interception'
import { PersonalRules } from './rules'
import './workbench.css'

type PendingAction = { kind: ProxyAction['kind'] | 'rules'; nodeId?: string }
type ProbeResult = { latency: number } | { failed: true }

function observationScope(data: ProxyWorkbench) {
  return JSON.stringify([
    data.profileId, data.bundleId, data.mode, data.deliveryMode, data.revision,
    data.orgRevision, data.personalRevision, data.process.processEpoch, data.traffic.processEpoch,
  ])
}

export function ProxyWorkbenchPanel() {
  const client = useQueryClient()
  const server = useAppStore((state) => state.host?.serverUrl)
  const user = useAppStore((state) => state.session?.user.userId)
  const scope = JSON.stringify([server, user])
  const query = useQuery({
    queryKey: ['proxy-workbench', server, user],
    queryFn: proxyStatus,
    retry: false,
    refetchInterval: (query) => query.state.data?.process.state === 'running' ? 3_000 : 10_000,
    refetchIntervalInBackground: false,
  })

  return (
    <Workbench
      key={scope}
      data={query.data}
      readFailed={query.isError}
      pendingRead={query.isPending}
      scope={scope}
      refresh={async () => { await Promise.all([query.refetch(), client.invalidateQueries({queryKey: ['local-proxy-interception', scope]})]) }}
    />
  )
}

function Workbench({ data, readFailed, pendingRead, scope, refresh }: {
  data?: ProxyWorkbench
  readFailed: boolean
  pendingRead: boolean
  scope: string
  refresh: () => Promise<void>
}) {
  const net = useNetworkText()
  const [busy, setBusy] = useState<PendingAction>()
  const processing = useRef(false)
  const [feedback, setFeedback] = useState<{ text: string; failed?: boolean }>()
  const [probePreference, setProbePreference] = useState<string>()
  const [observations, setObservations] = useState<{ scope: string; nodes: Record<string, ProbeResult> }>()
  const probeProfiles = data?.probeProfiles ?? []
  const probeProfile = probePreference && probeProfiles.includes(probePreference) ? probePreference : probeProfiles[0]
  const probeScope = data ? observationScope(data) : ''
  const enabled = (name: string) => !readFailed && data?.capabilities?.some((capability) =>
    capability.name === name && capability.state === 'available')
  const process = data?.process
  const running = data?.process.state === 'running'
  const stopped = process?.state === 'stopped'
  const startable = stopped || process?.state === 'failed' || process?.state === 'exited'
  const controllable = enabled('process_control') && process?.ownership === 'soha_owned'
  const stateLabel = readFailed ? net.proxyObservationStale
    : running ? net.proxyRunning
      : stopped ? net.proxyStopped : net.proxyAwaitingState
  const sampleKnown = !readFailed && running && data.traffic.state === 'fresh' && data.traffic.processEpoch === data.process.processEpoch
  const totalsKnown = !readFailed && running && data.traffic.state !== 'unavailable' && data.traffic.processEpoch === data.process.processEpoch
  const connectionsKnown = running && data.connections.processEpoch === data.process.processEpoch && enabled('connections')
  const simulated = data?.diagnostics?.some((item) => item.code === 'demo_simulation')
  const configured = !!data?.profileId
  const organizationBundle = Boolean(data?.bundleId)
  const appSubscription = !organizationBundle && data?.mode === 'app_subscription'
  const source = simulated ? net.proxyDemoSubscription
    : !configured ? net.proxySubscriptionUnconfigured
      : appSubscription ? net.proxyAppSubscription : net.proxyManagedSubscription
  const delivery = data?.deliveryMode === 'mapped_nodes' ? net.proxyMappedNodes
    : data?.deliveryMode === 'gateway' ? net.proxyGateway
      : data?.deliveryMode === 'direct_subscription' ? net.proxyDirectSubscription : net.proxyUnknown
  const canProbe = running && enabled('probe') && !!probeProfile

  function recordProbe(nodeId: string, profileId: string, result: ProbeResult) {
    const key = JSON.stringify([profileId, nodeId])
    setObservations((current) => ({
      scope: probeScope,
      nodes: { ...(current?.scope === probeScope ? current.nodes : {}), [key]: result },
    }))
  }

  async function act(input: ProxyAction) {
    if (processing.current) return
    processing.current = true
    setBusy(input)
    setFeedback(undefined)
    if (['start', 'stop', 'restart', 'repair', 'refresh_subscription'].includes(input.kind)) {
      setObservations(undefined)
    }
    try {
      const result = await proxyAction(input)
      if (input.kind === 'probe' && input.nodeId && input.probeProfileId) {
        const probe = result.probe
        if (observationScope(result) === probeScope) {
          const validLatency = probe?.nodeId === input.nodeId && Number.isFinite(probe.latencyMilliseconds) && probe.latencyMilliseconds >= 0
          recordProbe(input.nodeId, input.probeProfileId, validLatency ? { latency: probe.latencyMilliseconds } : { failed: true })
        }
      }
      if (input.kind === 'close') {
        const sameProcess = result.connections.processEpoch === input.processEpoch
        const remains = result.connections.items?.some((connection) => connection.connectionId === input.connectionId)
        setFeedback({
          text: !sameProcess ? net.proxyProcessChanged
            : remains ? net.proxyConnectionStillObserved : net.proxyConnectionGone,
        })
      }
      if (input.kind === 'refresh_subscription') {
        setFeedback({
          text: organizationBundle ? net.proxySubscriptionSynced
            : appSubscription ? net.proxySubscriptionUpdated : net.proxyConfigurationReapplied,
        })
      }
    } catch {
      if (input.kind === 'probe' && input.nodeId && input.probeProfileId) {
        recordProbe(input.nodeId, input.probeProfileId, { failed: true })
      } else {
        setFeedback({ text: net.proxyOperationFailed, failed: true })
      }
    } finally {
      await refresh()
      processing.current = false
      setBusy(undefined)
    }
  }

  const refreshLabel = organizationBundle ? net.proxySyncSubscription
    : appSubscription ? net.proxyUpdateSubscription : net.proxyReapplyConfiguration
  const refreshDisabled = !!busy || !configured || !enabled('subscription_refresh')

  return (
    <section className="proxy-workbench" aria-label={net.proxyLocalProxy}>
      {readFailed && (
        <Alert
          type="warning"
          showIcon
          title={net.proxyStatusReadFailed}
          action={<Button icon={<ReloadOutlined />} onClick={() => void refresh()}>{net.proxyRetry}</Button>}
        />
      )}
      {feedback && <Alert showIcon type={feedback.failed ? 'warning' : 'info'} title={feedback.text} />}
      {pendingRead && <Skeleton active paragraph={{ rows: 4 }} />}
      {data && (
        <>
          <section className="proxy-panel" aria-label="Mihomo">
            <header className="proxy-runtime">
              <div className="proxy-runtime-identity">
                <span aria-hidden="true" className="proxy-runtime-mark"><BranchesOutlined /></span>
                <div className="proxy-runtime-name">
                  <div className="proxy-runtime-status">
                    <h2>Mihomo</h2>
                    <Tag color={!readFailed && running ? 'success' : 'default'}>{stateLabel}</Tag>
                  </div>
                  <p>{simulated ? net.proxySimulated : process?.ownership === 'soha_owned' ? net.proxySohaManaged : net.proxyExternallyManaged}</p>
                </div>
              </div>
              <Space wrap>
                <Button
                  type="primary"
                  icon={<PlayCircleOutlined />}
                  loading={busy?.kind === 'start'}
                  disabled={!!busy || !controllable || !startable}
                  onClick={() => void act({ kind: 'start' })}
                >
                  {net.proxyStart}
                </Button>
                <Popconfirm
                  title={net.proxyStopConfirmTitle}
                  description={net.proxyStopConfirmBody}
                  onConfirm={() => act({ kind: 'stop' })}
                  disabled={!controllable || !running || !!busy}
                >
                  <Button icon={<PoweroffOutlined />} loading={busy?.kind === 'stop'} disabled={!!busy || !controllable || !running}>
                    {net.proxyStop}
                  </Button>
                </Popconfirm>
              </Space>
            </header>
            <dl className="proxy-traffic" aria-label={net.proxyTraffic}>
              <TrafficMetric icon={<ArrowUpOutlined />} label={net.proxyUploadRate} rate={sampleKnown ? data.traffic.uploadBytesPerSecond : null} total={totalsKnown ? data.traffic.uploadTotal : null} totalLabel={net.proxyTotalUpload} />
              <TrafficMetric icon={<ArrowDownOutlined />} label={net.proxyDownloadRate} rate={sampleKnown ? data.traffic.downloadBytesPerSecond : null} total={totalsKnown ? data.traffic.downloadTotal : null} totalLabel={net.proxyTotalDownload} />
              <div className="proxy-traffic-metric">
                <dt>{net.proxyActiveConnections}</dt>
                <dd>
                  <strong>{connectionsKnown ? data.connections.totalActive : '—'}</strong>
                  <small>{connectionsKnown ? net.proxyCurrentProcessSample : net.proxyNoSample}</small>
                </dd>
              </div>
            </dl>
          </section>

          <section className="proxy-panel proxy-subscription" aria-label={net.proxySubscription}>
            <div className="proxy-toolbar">
              <div>
                <h2>{net.proxySubscription}</h2>
                <p>{source}{configured && <> · {delivery}</>}</p>
              </div>
              <Popconfirm
                title={refreshLabel}
                description={net.proxyRefreshImpact}
                disabled={refreshDisabled}
                onConfirm={() => act({ kind: 'refresh_subscription' })}
              >
                <Button icon={<ReloadOutlined />} loading={busy?.kind === 'refresh_subscription'} disabled={refreshDisabled}>
                  {refreshLabel}
                </Button>
              </Popconfirm>
            </div>
            {configured && (
              <dl className="proxy-subscription-info">
                <div><dt>{net.proxyConfiguration}</dt><dd>{data.revision > 0 ? `r${data.revision}` : '—'}</dd></div>
                <div><dt>{net.proxyProfile}</dt><dd>{data.profileId}</dd></div>
              </dl>
            )}
          </section>
          {data.deliveryMode === 'direct_subscription' && <Alert type="warning" showIcon title={net.proxyDirectWarning} />}
        </>
      )}

      <section className="proxy-panel proxy-workspace">
        <Tabs items={[
          {
            key: 'nodes',
            label: net.proxyNodeSelection,
            children: (
              <div className="proxy-tab-content">
                {!!data?.groups?.length && (
                  <div className="proxy-toolbar proxy-node-toolbar">
                    <p>{running ? net.proxyChooseNode : net.proxyStartToSwitchNodes}</p>
                    {probeProfiles.length > 1 && (
                      <Select
                        aria-label={net.proxyProbeProfileLabel}
                        className="proxy-probe-profile"
                        disabled={!!busy || !canProbe}
                        value={probeProfile}
                        onChange={setProbePreference}
                        options={probeProfiles.map((profile) => ({ label: profile, value: profile }))}
                      />
                    )}
                  </div>
                )}
                {data?.groups?.length ? data.groups.map((group) => (
                  <div className="proxy-node-group" key={group.groupId}>
                    <strong>{group.label}</strong>
                    <Radio.Group
                      aria-label={group.label}
                      className="proxy-node-options"
                      disabled={!!busy || !running || !enabled('select') || group.type !== 'select'}
                      value={group.selectedNodeId}
                      onChange={(event) => void act({ kind: 'select', groupId: group.groupId, nodeId: event.target.value })}
                    >
                      {group.nodeIds.map((id) => {
                        const name = data.nodes.find((node) => node.nodeId === id)?.label || id
                        const measurement = canProbe && observations?.scope === probeScope
                          ? observations.nodes[JSON.stringify([probeProfile, id])] : undefined
                        const latency = !measurement ? '—'
                          : 'latency' in measurement ? `${Math.round(measurement.latency)} ms` : net.proxyProbeFailed
                        return (
                          <div className="proxy-node" key={id} data-selected={group.selectedNodeId === id}>
                            <Radio value={id}>{name}</Radio>
                            <span className="proxy-node-delay" aria-live="polite">{latency}</span>
                            <Button
                              aria-label={`${net.proxyProbe} ${name}`}
                              size="small"
                              type="text"
                              icon={<DashboardOutlined />}
                              disabled={!!busy || !canProbe}
                              loading={busy?.kind === 'probe' && busy.nodeId === id}
                              onClick={() => probeProfile && void act({ kind: 'probe', nodeId: id, probeProfileId: probeProfile })}
                            >
                              {net.proxyProbe}
                            </Button>
                          </div>
                        )
                      })}
                    </Radio.Group>
                  </div>
                )) : !pendingRead && !readFailed && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={net.proxyNoNodes} />}
                {running && !!data.groups?.length && !canProbe && <p className="proxy-help">{net.proxyProbeUnavailable}</p>}
              </div>
            ),
          },
          {
            key: 'interception',
            label: net.proxyNetworkTakeover,
            children: <div className="proxy-tab-content"><InterceptionPanel hideTitle scopeKey={scope} /></div>,
          },
          {
            key: 'rules',
            label: net.proxyRules,
            disabled: !data,
            children: data && (
              <div className="proxy-tab-content">
                <details>
                  <summary>{net.proxyOrganizationRules}</summary>
                  <p>{net.proxyRuleOrder}</p>
                  <RuleList rules={data.rules.effectiveRules || []} />
                  {(data.rules.conflicts || []).map((conflict) => (
                    <Alert key={conflict.ruleId} type="warning" title={`${conflict.ruleId}: ${conflict.reasonCode} (${conflict.blockingRuleId})`} />
                  ))}
                  <h4>{net.proxyMaskedRules}</h4>
                  <RuleList rules={data.maskedRules || []} />
                </details>
                <h3>{net.proxyMyRules}</h3>
                <PersonalRules key={JSON.stringify([data.profileId, data.bundleId])} data={data} disabled={!!busy || !enabled('rules')} save={async (input) => {
                  if (processing.current) throw new Error('proxy operation pending')
                  processing.current = true
                  setBusy({ kind: 'rules' })
                  setObservations(undefined)
                  try {
                    return await proxyRules(input)
                  } finally {
                    await refresh()
                    processing.current = false
                    setBusy(undefined)
                  }
                }} />
              </div>
            ),
          },
          {
            key: 'connections',
            label: net.proxyConnectionDetails,
            disabled: !data,
            children: (
              <div className="proxy-tab-content">
                {connectionsKnown ? (
                  <>
                    <p>{data.connections.returnedCount} / {data.connections.totalActive} {data.connections.truncated && net.proxyTruncatedSuffix}</p>
                    {(data.connections.items || []).map((connection) => (
                      <p key={connection.connectionId}>
                        {connection.destination || connection.network || net.proxyConnectionFallback} · ↑ {formatTransfer(connection.upload)} ↓ {formatTransfer(connection.download)}{' '}
                        <Popconfirm
                          title={net.proxyCloseConnectionConfirm}
                          onConfirm={() => act({ kind: 'close', connectionId: connection.connectionId, processEpoch: data.connections.processEpoch })}
                        >
                          <Button disabled={!!busy || !enabled('close_connection')}>{net.proxyCloseConnection}</Button>
                        </Popconfirm>
                      </p>
                    ))}
                  </>
                ) : <p>{net.proxyNoSample}</p>}
              </div>
            ),
          },
          {
            key: 'diagnostics',
            label: net.proxyDnsLogs,
            disabled: !data,
            children: data && (
              <div className="proxy-tab-content proxy-process-details">
                <Descriptions size="small" column={{ xs: 1, md: 2 }} items={[
                  { key: 'service', label: net.proxyService, children: data.state },
                  { key: 'engine', label: 'PID', children: process?.pid ?? '—' },
                ]} />
                <Space wrap>
                  <Button loading={busy?.kind === 'restart'} disabled={!!busy || !controllable} onClick={() => void act({ kind: 'restart' })}>{net.proxyRestart}</Button>
                  <Button loading={busy?.kind === 'repair'} disabled={!!busy || !controllable} onClick={() => void act({ kind: 'repair' })}>{net.proxyRepair}</Button>
                </Space>
                {(data.diagnostics || []).map((item) => <p key={item.code}>{item.state}: {item.message}</p>)}
                {(data.dns || []).map((record) => <p key={record.name}>{record.name}: {record.addresses.join(', ')} · {record.expiresAt}</p>)}
                {!!data.logs?.length && <pre className="proxy-log">{data.logs.map((log) => `${log.occurredAt} ${log.level} ${log.message}`).join('\n')}</pre>}
                <details>
                  <summary>{net.proxyAdvanced}</summary>
                  {(data.capabilities || []).map((capability) => <p key={capability.name}>{capability.name}: {capability.state} {capability.reasonCode}</p>)}
                </details>
              </div>
            ),
          },
        ]} />
      </section>
    </section>
  )
}

function RuleList({ rules }: { rules: ProxyRule[] }) {
  const net = useNetworkText()
  return rules.length ? (
    <ol>
      {rules.map((rule) => (
        <li key={rule.ruleId}>
          <Tag>{rule.source}</Tag>
          {rule.matcher.type}: {rule.matcher.value || '*'} → {rule.action.type} {rule.action.targetId} {!rule.enabled && net.proxyDisabledSuffix}
        </li>
      ))}
    </ol>
  ) : <Empty />
}

function TrafficMetric({ icon, label, rate, total, totalLabel }: {
  icon: ReactNode
  label: string
  rate: number | null
  total: number | null
  totalLabel: string
}) {
  return (
    <div className="proxy-traffic-metric">
      <dt>{icon} {label}</dt>
      <dd>
        <strong>{formatTransfer(rate, '/s')}</strong>
        <small>{totalLabel} {formatTransfer(total)}</small>
      </dd>
    </div>
  )
}

function formatTransfer(bytes: number | null, suffix = '') {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '—'
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  const power = bytes ? Math.min(units.length - 1, Math.max(0, Math.floor(Math.log2(bytes) / 10))) : 0
  return `${(bytes / 1024 ** power).toLocaleString(undefined, { maximumFractionDigits: power ? 1 : 0 })} ${units[power]}${suffix}`
}
