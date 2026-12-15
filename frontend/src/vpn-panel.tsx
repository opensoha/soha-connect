import { useId, useState } from 'react'
import { Alert, Button, Radio, Select } from 'antd'
import { GlobalOutlined, LoadingOutlined, PoweroffOutlined } from '@ant-design/icons'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createVPNIntent, getVPNConnectionOptions, getVPNCurrentConnection } from '@/api'
import { connectNetwork, disconnectNetwork, getNetworkStatus } from '@/native/host'
import { useAppStore } from '@/store'
import { useText } from '@/i18n'
import { useNetworkText } from '@/i18n/network-i18n'

function LatencyIndicator({ reading }: { reading: { text: string; ms?: number } }) {
  const bars = reading.ms == null ? 0 : reading.ms <= 50 ? 3 : reading.ms <= 100 ? 2 : 1
  return (
    <span className="vpn-entrance-latency" data-bars={bars}>
      <svg aria-hidden="true" viewBox="0 0 14 14" width="14" height="14" fill="currentColor">
        <rect x="1" y="8" width="3" height="5" rx="1" opacity={bars >= 1 ? 1 : .25} />
        <rect x="6" y="5" width="3" height="8" rx="1" opacity={bars >= 2 ? 1 : .25} />
        <rect x="11" y="1" width="3" height="12" rx="1" opacity={bars >= 3 ? 1 : .25} />
      </svg>
      {reading.text}
    </span>
  )
}

export function ManagedVPNPanel() {
  const text = useText()
  const net = useNetworkText()
  const connectionStateId = useId()
  const host = useAppStore(s => s.host)
  const user = useAppStore(s => s.session?.user.userId)
  const client = useQueryClient()
  const [profileId, setProfileId] = useState('')
  const [pendingChoice, setPendingChoice] = useState<{ profileId: string; selection: string } | null>(null)
  const [switching, setSwitching] = useState(false)
  const setRecovery = useAppStore(s => s.setVPNRecovery)
  const connectingOperations = useIsMutating({mutationKey:["vpn-connect"]})
  const supported = host?.app.platform === 'windows' || host?.app.platform === 'darwin'
  const statusQuery = useQuery({ queryKey: ['network-status'], queryFn: getNetworkStatus, enabled: supported, retry: false, refetchInterval: 5000, refetchIntervalInBackground: false })
  const status = statusQuery.data
  const deviceId = status?.deviceId || host?.app.deviceId || ''
  const optionsQuery = useQuery({ queryKey: ['vpn-options', host?.serverUrl, user, deviceId], queryFn: () => getVPNConnectionOptions(deviceId), enabled: Boolean(user && deviceId), retry: false, refetchInterval: 60000, refetchIntervalInBackground: false })
  const current = useQuery({ queryKey: ['vpn-current', user, deviceId], queryFn: () => getVPNCurrentConnection(deviceId), enabled: Boolean(user && deviceId && status?.sessionId), retry: false, refetchInterval: 10000, refetchIntervalInBackground: false })
  const details = current.data?.sessionId === status?.sessionId ? current.data : null
  const active = Boolean(status?.sessionId)
  const activeProfileId = active ? status?.profileId || details?.profileId : undefined
  const profiles = optionsQuery.data || []
  const activeProfile = profiles.find(p => p.profileId === activeProfileId)
  const profile = profiles.find(p => p.profileId === profileId) ?? activeProfile ?? (active ? undefined : profiles[0])
  const allowedEntrance = (id: string) => profile?.allowManualSelection && profile.candidates.some(c => c.available && c.gatewayId === id) ? id : 'auto'
  const needsCleanup = active || status?.state === 'degraded'
  const connected = active && status?.state === 'connected'
  const editingActiveProfile = connected && Boolean(activeProfileId) && activeProfileId === profile?.profileId
  const liveSelection = editingActiveProfile
    ? allowedEntrance(status?.selection === 'manual' ? status.gatewayId || 'auto' : 'auto')
    : 'auto'
  const selectedEntrance =
    pendingChoice && pendingChoice.profileId === profile?.profileId
      ? allowedEntrance(pendingChoice.selection)
      : liveSelection
  const hasPendingSwitch = active && Boolean(profile) && (!editingActiveProfile || selectedEntrance !== liveSelection)
  const operation = useMutation({
    mutationKey: ['vpn-connect'],
    mutationFn: async ({ disconnect = false, automatic = false, targetProfile = profile?.profileId, targetSelection = selectedEntrance }: { disconnect?: boolean; automatic?: boolean; targetProfile?: string; targetSelection?: string } = {}) => {
      if (!automatic) setRecovery(null)
      if (disconnect || active || status?.state === 'degraded') {
        const cleared = await disconnectNetwork()
        client.setQueryData(['network-status'], cleared)
        if (cleared.state !== 'disconnected') throw new Error(net.vpnPreviousCleanupIncomplete)
        if (disconnect) return cleared
      }
      if (!profile || !targetProfile || !deviceId) throw new Error(text.networkVPNWaitingPolicy)
      const intent = await createVPNIntent({ deviceId, profileId: targetProfile, selection: targetSelection === 'auto' ? 'auto' : 'manual', ...(targetSelection === 'auto' ? {} : { gatewayId: targetSelection }) })
      const result = await connectNetwork({ intentId: intent.intentId, intentToken: intent.token, requestId: crypto.randomUUID() })
      if (result.failoverOnDisconnect && !automatic) setRecovery({ profileId: targetProfile, selection: targetSelection || 'auto', max: result.maxAttempts || 1, cooldown: Math.max(5, result.retryCooldownSeconds || 30), failures: 0, attempts: 0, nextAt: 0 })
      return result
    },
    onSuccess: result => {
      setPendingChoice(null)
      client.setQueryData(['network-status'], result)
    },
    onSettled: () => { setSwitching(false); void client.invalidateQueries({ queryKey: ['network-status'] }); void client.invalidateQueries({ queryKey: ['vpn-current'] }) },
  })
  const busy = connectingOperations > 0 || operation.isPending || status?.state === 'connecting'
  const actual = activeProfile?.candidates.find(c => c.gatewayId === status?.gatewayId)
  const activeServer = connected ? actual?.name || details?.gatewayName || status?.gatewayId : undefined
  const serverLabel = (editingActiveProfile && activeServer) || profile?.candidates.find(c => c.gatewayId === selectedEntrance)?.name || net.vpnAutomatic
  const serverField = connected && !editingActiveProfile ? net.vpnTargetServer : net.vpnCurrentServer
  const canConnect = supported && !busy && statusQuery.isSuccess && Boolean(profile?.available)
  const measuredAtMs = status?.probeMeasuredAt ? Date.parse(status.probeMeasuredAt) : NaN
  const measuredAgeSeconds = Number.isFinite(measuredAtMs) ? Math.max(0, Math.floor((Date.now() - measuredAtMs) / 1000)) : null
  const measuredLabel = status?.demo
    ? net.vpnSimulatedLatency
    : measuredAgeSeconds === null
      ? net.vpnProbeOnConnectHint
      : measuredAgeSeconds > 60
        ? net.vpnStale
        : `${net.vpnLastMeasuredAgo} ${measuredAgeSeconds}${net.vpnSecondsAgo}`
  const latency = (id: string): { text: string; ms?: number } => {
    const measuredAt = status?.probeMeasuredAt ? Date.parse(status.probeMeasuredAt) : NaN
    if (!Number.isFinite(measuredAt)) return { text: net.vpnNotMeasured }
    if (Date.now() - measuredAt > 60000) return { text: net.vpnStale }
    const result = status?.probeResults?.find(sample => sample.gatewayId === id)
    if (!result) return { text: net.vpnNotMeasured }
    const samples = result.rttSamplesMs.filter(value => Number.isFinite(value) && value >= 0).sort((a, b) => a - b)
    const ms = samples[Math.floor(samples.length / 2)]
    return ms == null ? { text: net.vpnProbeFailed } : { ms, text: `${ms.toFixed(0)} ms` }
  }
  const candidates = profile?.candidates.map(candidate => ({
    ...candidate,
    reading: candidate.available ? latency(candidate.gatewayId) : { text: net.vpnUnavailable },
  })) ?? []
  const fastest = profile?.selectionStrategy === 'latency'
    ? candidates.reduce<{ text: string; ms?: number } | undefined>((best, { reading }) =>
      reading.ms != null && (best?.ms == null || reading.ms < best.ms) ? reading : best, undefined)
    : undefined
  const autoPolicy = profile?.selectionStrategy === 'latency' ? net.vpnLatencyFirst
    : profile?.selectionStrategy === 'provider' ? net.vpnProviderFirst : net.vpnPriority
  const number = (value?: number, unit = '') => value == null ? net.vpnNotCollected : `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })}${unit}`
  const phase = status?.phase === 'measuring' ? net.vpnMeasuring : status?.phase === 'selecting' ? net.vpnSelectingEntrance : text.networkConnecting
  const connectionState = !supported ? text.networkVPNUnavailable
    : switching ? net.vpnSwitching
    : busy ? phase
    : statusQuery.isPending || optionsQuery.isFetching ? text.checking
    : statusQuery.isError ? text.networkServiceUnavailable
    : connected ? text.networkConnected
    : !profile ? text.networkVPNWaitingPolicy : text.networkDisconnected
  const connectionAction = needsCleanup ? text.networkDisconnect : text.networkConnect
  const canToggleConnection = needsCleanup ? supported && !busy && !statusQuery.isError : canConnect
  return <div className="vpn-content">
    <section className="endpoint-hero-card" aria-label={text.networkVPNManaged}>
      <div className="endpoint-hero-head">
        <div className="endpoint-hero-identity">
          <span aria-hidden="true" className={`endpoint-hero-badge${connected ? ' is-connected' : busy ? ' is-busy' : ''}`}>
            <GlobalOutlined />
            <span className="endpoint-hero-dot" />
          </span>
          <div className="endpoint-hero-copy">
            <div className="endpoint-hero-title-row">
              <h2>{profile?.name || text.networkVPNManaged}</h2>
              <span className={`endpoint-state-pill${connected ? ' is-connected' : ''}`} id={connectionStateId} role="status">
                {connectionState}
              </span>
            </div>
            <div className="endpoint-hero-sub">
              {profiles.length > 1 || (!profile && profiles.length > 0) ? (
                <Select
                  aria-label={net.vpnConnectionProfile}
                  className="vpn-profile-select"
                  disabled={busy}
                  onChange={id => { setProfileId(id); setPendingChoice(null) }}
                  options={profiles.map(p => ({ value: p.profileId, label: p.name }))}
                  size="small"
                  value={profile?.profileId}
                />
              ) : null}
              {profile ? (
                <div className="vpn-current-server">
                  <span>{serverField}:</span>
                  {selectedEntrance === 'auto' ? <span className="vpn-auto-badge">AUTO</span> : null}
                  <strong>{serverLabel}</strong>
                </div>
              ) : null}
              {activeServer && !editingActiveProfile ? (
                <span className="vpn-connect-hint">{net.vpnCurrentServer} · {activeServer}</span>
              ) : null}
            </div>
          </div>
        </div>

        <Button
          aria-busy={busy}
          aria-describedby={connectionStateId}
          aria-label={connectionAction}
          className="network-connect-button"
          data-connected={connected}
          disabled={!canToggleConnection}
          icon={busy ? <LoadingOutlined spin /> : <PoweroffOutlined />}
          onClick={() => operation.mutate({ disconnect: needsCleanup })}
          shape="round"
          size="large"
          type={connected ? 'default' : 'primary'}
        >
          {canToggleConnection ? connectionAction : connectionState}
        </Button>
      </div>

      {active ? (
        <dl className="network-link-details endpoint-hero-metrics" aria-label={text.networkStatus}>
          <div><dt>{net.vpnTunnelIP}</dt><dd>{status?.tunnelIP || details?.tunnelIP || '—'}</dd></div>
          <div><dt>{net.vpnSessionDuration}</dt><dd>{status?.connectedAt ? `${Math.max(0, Math.floor((Date.now()-Date.parse(status.connectedAt))/1000))} s` : '—'}</dd></div>
          <div><dt>{net.vpnTransferRate}</dt><dd>{number(details?.uploadBytesPerSecond == null ? undefined : details.uploadBytesPerSecond / 1024, ' KiB/s')} / {number(details?.downloadBytesPerSecond == null ? undefined : details.downloadBytesPerSecond / 1024, ' KiB/s')}</dd></div>
        </dl>
      ) : null}
    </section>

    {profile ? (
      <section className="vpn-access-points-card" aria-label={net.vpnAccessPoint}>
        <div className="vpn-access-points-header">
          <div className="vpn-access-points-heading">
            <div className="vpn-access-points-title-row">
              <h3>{net.vpnAccessPoint}</h3>
              <span className="vpn-access-points-count">
                {candidates.length} {net.vpnAccessPointCount}
              </span>
            </div>
            <span className="vpn-access-points-meta">
              {net.vpnAutoStrategyLabel} · {autoPolicy} · {measuredLabel}
            </span>
          </div>
          {active ? (
            <div className="vpn-access-points-actions">
              {hasPendingSwitch ? (
                <Button
                  disabled={busy}
                  onClick={() => setPendingChoice(null)}
                  size="small"
                  type="text"
                >
                  {net.vpnResetSelection}
                </Button>
              ) : null}
              <Button
                disabled={!canConnect || selectedEntrance !== allowedEntrance(selectedEntrance)}
                onClick={() => {
                  setSwitching(true)
                  operation.mutate({ targetProfile: profile.profileId, targetSelection: selectedEntrance })
                }}
                shape="round"
                size="small"
                type={hasPendingSwitch ? 'primary' : 'default'}
              >
                {net.vpnConfirmSwitch}
              </Button>
            </div>
          ) : null}
        </div>
        {!profile.allowManualSelection ? (
          <p className="vpn-policy-hint">{net.vpnManualDisabledHint}</p>
        ) : null}
        <Radio.Group
          aria-label={net.vpnAccessPoint}
          className="vpn-entrance-grid"
          disabled={busy || !profile.available}
          onChange={event => setPendingChoice({ profileId: profile.profileId, selection: event.target.value })}
          value={selectedEntrance}
        >
          <Radio className="vpn-entrance-card is-auto" value="auto">
            <div className="vpn-entrance-main">
              <div className="vpn-entrance-title">
                <span className="vpn-auto-badge">AUTO</span>
                <strong>{net.vpnAutoSelectTitle}</strong>
                {editingActiveProfile && status?.selection !== 'manual' && activeServer ? (
                  <span className="vpn-connected-pill">
                    {net.vpnActiveNodeBadge} · {activeServer}
                  </span>
                ) : null}
              </div>
              <small>{autoPolicy}</small>
            </div>
            {fastest ? <LatencyIndicator reading={fastest} /> : null}
          </Radio>
          {candidates.map(candidate => {
            const isLiveNode = connected && status?.gatewayId === candidate.gatewayId
            const candidateMeta = [candidate.region, candidate.providerName || candidate.providerCode].filter(Boolean).join(' · ')
            return (
              <Radio
                className={`vpn-entrance-card${isLiveNode ? ' is-live' : ''}`}
                disabled={!profile.allowManualSelection || !candidate.available}
                key={candidate.gatewayId}
                value={candidate.gatewayId}
              >
                <div className="vpn-entrance-main">
                  <div className="vpn-entrance-title">
                    <strong>{candidate.name}</strong>
                    {isLiveNode ? <span className="vpn-connected-pill">{net.vpnActiveNodeBadge}</span> : null}
                  </div>
                  {candidateMeta ? <small>{candidateMeta}</small> : null}
                </div>
                <LatencyIndicator reading={candidate.reading} />
              </Radio>
            )
          })}
        </Radio.Group>
      </section>
    ) : (
      <section className="vpn-access-points-card vpn-access-points-empty" aria-label={net.vpnAccessPoint}>
        <div className="vpn-access-points-header">
          <div className="vpn-access-points-heading">
            <div className="vpn-access-points-title-row">
              <h3>{net.vpnAccessPoint}</h3>
              <span className="vpn-access-points-count">{text.networkVPNWaitingPolicy}</span>
            </div>
          </div>
        </div>
        <div aria-hidden="true" className="vpn-empty-skeleton-grid">
          <div className="vpn-empty-tile is-auto">
            <span className="vpn-skeleton-bar" style={{ width: '42%' }} />
            <span className="vpn-skeleton-bar" style={{ width: '64px' }} />
          </div>
          <div className="vpn-empty-tile">
            <span className="vpn-skeleton-bar" style={{ width: '58%' }} />
            <span className="vpn-skeleton-bar" style={{ width: '44px' }} />
          </div>
          <div className="vpn-empty-tile">
            <span className="vpn-skeleton-bar" style={{ width: '52%' }} />
            <span className="vpn-skeleton-bar" style={{ width: '44px' }} />
          </div>
        </div>
        <p className="vpn-empty-caption">
          <strong>{net.vpnEmptyNodesTitle}</strong> — {net.vpnEmptyNodesHint}
        </p>
      </section>
    )}
    {!supported ? <Alert title={text.networkWindowsOnly} showIcon type="info" /> : null}
    {optionsQuery.isError || operation.isError ? <Alert showIcon type="error" title={(optionsQuery.error || operation.error)?.message} action={<Button size="small" onClick={() => optionsQuery.refetch()}>{text.retry}</Button>} /> : null}
    {status?.diagnostic ? <Alert showIcon type="warning" title={status.diagnostic} /> : null}
  </div>
}
