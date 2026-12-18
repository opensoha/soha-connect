import { useSyncExternalStore, useId, useState } from 'react'
import { Alert, Button, Select } from 'antd'
import { GlobalOutlined, LoadingOutlined, PoweroffOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { onlineManager, useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { captureServerRequestScope, createVPNIntent, getVPNConnectionOptions, getVPNCurrentConnection, vpnIntentValid } from '@/api'
import { connectNetwork, disconnectNetwork, getNetworkStatus } from '@/native/host'
import { ConnectionStage } from '@/components/connection-stage'
import { useAppStore } from '@/store'
import { useText } from '@/i18n'
import { useNetworkText } from '@/i18n/network-i18n'
import { awaitingVPNPresence, canRecoverVPN, createVPNRecoveryPlan, vpnRecoveryScope } from '@/vpn-recovery'
import './styles/vpn.css'

type VPNOperation = {
  disconnect: boolean
  needsCleanup: boolean
  targetProfile?: string
  targetSelection: string
  deviceId: string
  isCurrent: () => boolean
}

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
  const recoveryPlan = useAppStore(s => s.vpnRecovery)
  const recoveryScope = useAppStore(vpnRecoveryScope)
  const connectingOperations = useIsMutating({ mutationKey: ['vpn-connect'] })
  const supported = host?.app.platform === 'windows' || host?.app.platform === 'darwin'
  const online = useSyncExternalStore(onlineManager.subscribe, () => onlineManager.isOnline())
  const statusQuery = useQuery({ networkMode: 'always', queryKey: ['network-status'], queryFn: getNetworkStatus, enabled: supported, retry: false, refetchInterval: 5000, refetchIntervalInBackground: false })
  const status = statusQuery.data
  const deviceId = status?.deviceId || host?.app.deviceId || ''
  const optionsKey = ['vpn-options', host?.serverUrl, user, deviceId]
  const optionsQuery = useQuery({ queryKey: optionsKey, queryFn: () => getVPNConnectionOptions(deviceId), enabled: Boolean(user && deviceId), retry: false, refetchInterval: 60000, refetchIntervalInBackground: false })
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
  const hasPendingSwitch = active && Boolean(profile) && (profile?.profileId !== activeProfileId || selectedEntrance !== liveSelection)
  const waitingToRecover = recoveryPlan?.scope === recoveryScope && recoveryPlan.attempts < recoveryPlan.max &&
    Boolean(status && (canRecoverVPN(recoveryPlan, status) || awaitingVPNPresence(recoveryPlan, status)))
  const operation = useMutation({
    mutationKey: ['vpn-connect'],
    networkMode: 'always',
    mutationFn: async ({ disconnect, needsCleanup, targetProfile, targetSelection, deviceId, isCurrent }: VPNOperation) => {
      if (!isCurrent()) return
      const clear = async () => {
        setRecovery(null)
        const cleared = await disconnectNetwork()
        if (!isCurrent()) return
        client.setQueryData(['network-status'], cleared)
        if (cleared.state !== 'disconnected' || cleared.sessionId) throw new Error(net.vpnPreviousCleanupIncomplete)
        return cleared
      }
      if (disconnect) return clear()
      if (!onlineManager.isOnline()) throw new Error(net.vpnOffline)
      if (!targetProfile || !deviceId) throw new Error(text.networkVPNWaitingPolicy)
      const targetReady = () => {
        const options = client.getQueryState<typeof profiles>(optionsKey)
        const target = options?.data?.find(p => p.profileId === targetProfile)
        return onlineManager.isOnline() && options?.status === 'success' && options.fetchStatus === 'idle' &&
          target?.available && (targetSelection === 'auto' || (target.allowManualSelection &&
            target.candidates.some(c => c.available && c.gatewayId === targetSelection)))
      }
      if (!targetReady()) throw new Error(text.networkVPNWaitingPolicy)
      if (needsCleanup) {
        await optionsQuery.refetch({ throwOnError: true })
        if (!isCurrent()) return
        if (!targetReady()) throw new Error(text.networkVPNWaitingPolicy)
      }
      const intent = await createVPNIntent({ deviceId, profileId: targetProfile, selection: targetSelection === 'auto' ? 'auto' : 'manual', ...(targetSelection === 'auto' ? {} : { gatewayId: targetSelection }) })
      if (!isCurrent()) return
      const checkGrant = (grant: typeof intent) => {
        if (!onlineManager.isOnline()) throw new Error(net.vpnOffline)
        if (!vpnIntentValid(grant)) throw new Error(net.vpnGrantExpired)
      }
      const cachedSession = () => client.getQueryData<typeof status>(['network-status'])?.sessionId
      checkGrant(intent)
      if (!targetReady() || cachedSession() !== status?.sessionId) throw new Error(net.vpnConnectionChanged)
      if (needsCleanup && !await clear()) return
      if (!isCurrent()) return
      setRecovery(null)
      const connect = (grant: typeof intent) => {
        checkGrant(grant)
        if (cachedSession()) throw new Error(net.vpnConnectionChanged)
        return connectNetwork({ intentId: grant.intentId, intentToken: grant.token, requestId: crypto.randomUUID() })
      }
      let result
      try {
        if (!onlineManager.isOnline()) throw new Error(net.vpnOffline)
        if (!targetReady()) throw new Error(net.vpnConnectionChanged)
        result = await connect(intent)
      } catch (error) {
        if (!connected || !activeProfileId || !isCurrent()) throw error
        const manual = status?.selection === 'manual' && status.gatewayId
        setProfileId(activeProfileId)
        setPendingChoice({ profileId: activeProfileId, selection: manual || 'auto' })
        if (!onlineManager.isOnline()) throw error
        try {
          const current = await getNetworkStatus()
          if (!isCurrent()) return
          if (current.state !== 'disconnected' || current.sessionId || current.deviceId !== deviceId || !onlineManager.isOnline()) {
            throw Object.assign(new Error(net.vpnConnectionChanged), { cause: error })
          }
          const previous = await createVPNIntent({ deviceId, profileId: activeProfileId, selection: manual ? 'manual' : 'auto', ...(manual ? { gatewayId: manual } : {}) })
          if (!isCurrent()) return
          const restored = await connect(previous)
          if (!isCurrent()) return
          client.setQueryData(['network-status'], restored)
          setRecovery(createVPNRecoveryPlan(recoveryScope, activeProfileId, manual || 'auto', restored))
        } catch (restoreError) {
          if (!isCurrent()) return
          const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)
          throw Object.assign(new Error([message(error), net.vpnRestoreFailed, message(restoreError)].join(' ')), { cause: restoreError })
        }
        throw error
      }
      if (!isCurrent()) return
      setRecovery(createVPNRecoveryPlan(recoveryScope, targetProfile, targetSelection, result))
      return result
    },
    onSuccess: (result, { isCurrent }) => {
      if (!result || !isCurrent()) return
      setPendingChoice(null)
      client.setQueryData(['network-status'], result)
    },
    onSettled: (_result, _error, { isCurrent }) => {
      setSwitching(false)
      if (!isCurrent()) return
      void client.invalidateQueries({ queryKey: ['network-status'] })
      void client.invalidateQueries({ queryKey: ['vpn-current'] })
    },
  })
  const runOperation = (disconnect = false) => {
    const sameSession = captureServerRequestScope()
    operation.mutate({
      disconnect,
      needsCleanup,
      targetProfile: profile?.profileId,
      targetSelection: selectedEntrance,
      deviceId,
      isCurrent: () => {
        const state = useAppStore.getState()
        return sameSession() && Boolean(user) && state.session?.user.userId === user &&
          state.host?.serverUrl === host?.serverUrl && state.host?.app.deviceId === host?.app.deviceId
      },
    })
  }
  const operationError = operation.variables?.isCurrent() ? operation.error : null
  const busy = connectingOperations > 0 || operation.isPending || status?.state === 'connecting'
  const actual = activeProfile?.candidates.find(c => c.gatewayId === status?.gatewayId)
  const activeServer = connected ? actual?.name || details?.gatewayName || status?.gatewayId : undefined
  const previousGateway = status?.recoveryPreviousGatewayId
  const previousServer = previousGateway ?
    profiles.find(entry => entry.profileId === status?.profileId)?.candidates.find(candidate => candidate.gatewayId === previousGateway)?.name ||
    previousGateway : null
  const selectionReasons: Record<string, string> = {
    auto_latency: net.vpnSelectedByLatency,
    auto_provider: net.vpnSelectedByProvider,
    auto_priority: net.vpnSelectedByPriority,
    manual_gateway_selected: net.vpnSelectedManually,
    measurements_unavailable_priority_fallback: net.vpnMeasurementFallback,
    manual_fallback_to_auto: net.vpnManualFallback,
    auto_gateway_retry: net.vpnAutomaticFallback,
  }
  const selectionResult = connected && status?.selectionReason && Object.prototype.hasOwnProperty.call(selectionReasons, status.selectionReason)
    ? selectionReasons[status.selectionReason]
    : null
  const canConnect = supported && online && optionsQuery.isSuccess && optionsQuery.fetchStatus === 'idle' && !busy && statusQuery.isSuccess && Boolean(profile?.available)
  const measuredAtMs = status?.probeMeasuredAt && (!status.profileId || status.profileId === profile?.profileId)
    ? Date.parse(status.probeMeasuredAt)
    : NaN
  const measuredAgeSeconds = Number.isFinite(measuredAtMs) ? Math.max(0, Math.floor((Date.now() - measuredAtMs) / 1000)) : null
  const measuredLabel = status?.demo
    ? net.vpnSimulatedLatency
    : measuredAgeSeconds === null
      ? net.vpnProbeOnConnectHint
      : measuredAgeSeconds > 60
        ? net.vpnStale
        : `${net.vpnLastMeasuredAgo} ${measuredAgeSeconds}${net.vpnSecondsAgo}`
  const latency = (id: string): { text: string; ms?: number } => {
    if (measuredAgeSeconds === null) return { text: net.vpnNotMeasured }
    if (measuredAgeSeconds > 60) return { text: net.vpnStale }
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
  const activeLatency = editingActiveProfile && status?.selection === 'auto'
    ? candidates.find(candidate => candidate.gatewayId === status.gatewayId)?.reading
    : undefined
  const autoPolicy = profile?.selectionStrategy === 'latency' ? net.vpnLatencyFirst
    : profile?.selectionStrategy === 'provider' ? net.vpnProviderFirst : net.vpnPriority
  const entrances = [
    {
      value: 'auto',
      label: net.vpnAutoSelectTitle,
      meta: [autoPolicy, measuredLabel].join(' · '),
      reading: activeLatency,
      live: false,
      disabled: false,
    },
    ...candidates.map(candidate => ({
      value: candidate.gatewayId,
      label: candidate.name,
      meta: [candidate.region !== candidate.name && candidate.region, candidate.providerName || candidate.providerCode].filter(Boolean).join(' · '),
      reading: candidate.reading,
      live: editingActiveProfile && status?.gatewayId === candidate.gatewayId,
      disabled: !profile?.allowManualSelection || !candidate.available,
    })),
  ]
  const renderEntrance = (entry: typeof entrances[number], expanded: boolean) => (
    <span className="vpn-node">
      {entry.value === 'auto' ? <span className="vpn-auto-badge">AUTO</span> : null}
      <span className="vpn-node-info">
        <span>{entry.label}</span>
        {expanded && entry.meta ? <small>{entry.meta}</small> : null}
      </span>
      {expanded && entry.live ? <span className="vpn-connected-pill">{net.vpnActiveNodeBadge}</span> : null}
      {entry.reading ? <LatencyIndicator reading={entry.reading} /> : null}
    </span>
  )
  const number = (value?: number, unit = '') => value == null ? net.vpnNotCollected : `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })}${unit}`
  const phase = status?.phase === 'measuring' ? net.vpnMeasuring : status?.phase === 'selecting' ? net.vpnSelectingEntrance : text.networkConnecting
  const connectionState = !supported ? text.networkVPNUnavailable
    : switching ? net.vpnSwitching
    : busy ? phase
    : statusQuery.isPending || optionsQuery.isLoading ? text.checking
    : statusQuery.isError ? text.networkVPNUnavailable
    : connected ? text.networkConnected
    : waitingToRecover ? net.vpnReconnectPending
    : !profile ? text.networkVPNWaitingPolicy : text.networkDisconnected
  const connectionAction = waitingToRecover ? net.vpnCancelReconnect : needsCleanup ? text.networkDisconnect : text.networkConnect
  const canToggleConnection = waitingToRecover ? supported && !busy
    : needsCleanup ? supported && !busy && !statusQuery.isError : canConnect
  return <div className="vpn-content">
    <section aria-label={text.navVPN} className="connection-surface">
      <ConnectionStage
        icon={connected ? <SafetyCertificateOutlined /> : <GlobalOutlined />}
        connected={connected}
        state={connectionState}
        stateId={connectionStateId}
        detail={<>
          {profiles.length > 1 || (!profile && profiles.length > 0) ? (
            <Select
              aria-label={net.vpnConnectionProfile}
              disabled={busy}
              onChange={id => { setProfileId(id); setPendingChoice(null) }}
              options={profiles.map(p => ({ value: p.profileId, label: p.name }))}
              placeholder={net.vpnConnectionProfile}
              value={profile?.profileId}
            />
          ) : <span className="vpn-profile-name" title={profile?.name}>{profile?.name || text.networkVPNManaged}</span>}
          {profile ? (
            <Select
              aria-label={net.vpnAccessPoint}
              className="vpn-entrance-select"
              disabled={busy || !profile.available}
              listHeight={200}
              virtual={false}
              options={entrances}
              optionRender={({ data }) => renderEntrance(data, true)}
              labelRender={({ value }) => renderEntrance(entrances.find(entry => entry.value === value) ?? entrances[0], false)}
              onChange={selection => setPendingChoice({ profileId: profile.profileId, selection })}
              value={selectedEntrance}
            />
          ) : null}
          {profile && !profile.allowManualSelection ? <small>{net.vpnManualDisabledHint}</small> : null}
        </>}
      >
        {hasPendingSwitch ? (
          <div className="vpn-switch-actions">
            <Button disabled={busy} onClick={() => { setProfileId(''); setPendingChoice(null) }}>
              {net.vpnResetSelection}
            </Button>
            <Button
              disabled={!canConnect}
              onClick={() => { setSwitching(true); runOperation() }}
              type="primary"
            >
              {net.vpnConfirmSwitch}
            </Button>
          </div>
        ) : null}
        <Button
          aria-busy={busy}
          aria-describedby={connectionStateId}
          aria-label={connectionAction}
          className="network-connect-button"
          data-connected={connected}
          disabled={!canToggleConnection}
          icon={busy ? <LoadingOutlined spin /> : <PoweroffOutlined />}
          onClick={() => {
            if (waitingToRecover) setRecovery(null)
            else runOperation(needsCleanup)
          }}
          size="large"
          type={connected || waitingToRecover ? 'default' : 'primary'}
        >
          {connectionAction}
        </Button>
      </ConnectionStage>

      {active || previousServer ? (
        <dl className="network-status-values vpn-connection-facts" aria-label={text.networkStatus}>
          {activeServer ? (
            <div>
              <dt>{net.vpnCurrentServer}</dt>
              <dd className="vpn-connection-server">
                {status?.selection === 'auto' ? <span className="vpn-auto-badge">AUTO</span> : null}
                <span>{activeServer}</span>
              </dd>
            </div>
          ) : null}
          {selectionResult ? <div><dt>{net.vpnSelectionResult}</dt><dd>{selectionResult}</dd></div> : null}
          {previousServer ? <div><dt>{net.vpnPreviousServer}</dt><dd>{previousServer}</dd></div> : null}
          {active ? <>
            <div><dt>{net.vpnTunnelIP}</dt><dd>{status?.tunnelIP || details?.tunnelIP || '—'}</dd></div>
            <div><dt>{net.vpnSessionDuration}</dt><dd>{status?.connectedAt ? `${Math.max(0, Math.floor((Date.now()-Date.parse(status.connectedAt))/1000))} s` : '—'}</dd></div>
            <div><dt>{net.vpnTransferRate}</dt><dd>{number(details?.uploadBytesPerSecond == null ? undefined : details.uploadBytesPerSecond / 1024, ' KiB/s')} / {number(details?.downloadBytesPerSecond == null ? undefined : details.downloadBytesPerSecond / 1024, ' KiB/s')}</dd></div>
          </> : null}
        </dl>
      ) : null}
    </section>

    {!supported ? <Alert title={text.networkVPNPlatforms} showIcon type="info" /> : null}
    {optionsQuery.isError || operationError ? <Alert showIcon type="error" title={(operationError || optionsQuery.error)?.message} action={optionsQuery.isError ? <Button size="small" onClick={() => optionsQuery.refetch()}>{text.retry}</Button> : undefined} /> : null}
    {status?.diagnostic && !waitingToRecover ? (
      <Alert showIcon type="warning" title={status.diagnostic === 'vpn_network_changed_during_selection' ? net.vpnNetworkChangedDuringSelection : status.diagnostic} />
    ) : null}
  </div>
}
