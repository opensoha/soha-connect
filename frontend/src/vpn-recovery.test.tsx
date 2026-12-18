import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { ApiError, createVPNIntent, getVPNConnectionOptions, getVPNCurrentConnection, invalidateServerRequests } from '@/api'
import { connectNetwork, disconnectNetwork, getNetworkStatus, HostError } from '@/native/host'
import { useAppStore } from '@/store'
import type { NetworkServiceStatus, Session } from '@/types'
import { ManagedVPNPanel } from '@/vpn-panel'
import { createVPNRecoveryPlan, VPNRecovery, vpnRecoveryScope } from '@/vpn-recovery'

vi.mock('@/api', async importOriginal => ({
  ...await importOriginal<typeof import('@/api')>(),
  createVPNIntent: vi.fn(),
  getVPNConnectionOptions: vi.fn().mockResolvedValue([]),
  getVPNCurrentConnection: vi.fn().mockResolvedValue(null),
}))

vi.mock('@/native/host', async importOriginal => ({
  ...await importOriginal<typeof import('@/native/host')>(),
  getNetworkStatus: vi.fn(),
  connectNetwork: vi.fn(),
  disconnectNetwork: vi.fn(),
}))

const intent = { intentId: 'issued-intent', token: 'issued-token', expiresAt: '2026-12-17T09:15:00Z' }
const connected: NetworkServiceStatus = {
  state: 'connected',
  runtimeId: 'runtime-1',
  deviceId: 'enrolled-device',
  sessionId: 'session-before',
  profileId: 'vpn-profile',
  configurationVersion: 1,
  policyVersion: 1,
  uptimeSeconds: 0,
  failoverOnDisconnect: true,
  retryCooldownSeconds: 5,
  maxAttempts: 2,
}
const disconnected: NetworkServiceStatus = {
  ...connected,
  state: 'disconnected',
  sessionId: undefined,
  diagnostic: 'network_changed_requires_reconnect',
  recoverySessionId: connected.sessionId,
  recoveryValidUntil: '2026-12-17T09:15:00Z',
}
const session: Session = {
  user: { userId: 'employee', userName: 'employee', email: '', roles: [], teams: [], projects: [], tags: [] },
  accessToken: 'fixture-only',
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>(finish => { resolve = finish })
  return { promise, resolve }
}

describe('managed VPN recovery', () => {
  const app = useAppStore.getState()
  let container: HTMLDivElement
  let root: Root
  let client: QueryClient
  let online: MockInstance<() => boolean>

  beforeEach(async () => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-17T09:00:00Z'))
    online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    app.setHost({
      serverUrl: 'https://soha.example',
      configurationSource: 'runtime',
      managedByEnvironment: false,
      app: {
        name: 'Soha Connect', version: 'fixture', platform: 'darwin',
        arch: 'arm64', deviceId: 'app-device', logDirectory: '', updateSupported: false,
      },
    })
    app.commitSession(session)
    app.setVPNRecovery(createVPNRecoveryPlan(vpnRecoveryScope(useAppStore.getState()), 'vpn-profile', 'chosen-gateway', connected))
    vi.mocked(createVPNIntent).mockResolvedValue(intent)
    vi.mocked(getNetworkStatus).mockResolvedValue(connected)
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
      <StrictMode><QueryClientProvider client={client}><VPNRecovery /></QueryClientProvider></StrictMode>,
    ))
    await flush()
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    client.clear()
    container.remove()
    app.clearSession()
    onlineManager.setOnline(true)
    online.mockRestore()
    vi.useRealTimers()
  })

  async function flush(ms = 1) {
    await act(async () => vi.advanceTimersByTimeAsync(ms))
  }

  async function updateStatus(status: NetworkServiceStatus) {
    vi.mocked(getNetworkStatus).mockResolvedValue(status)
    await act(async () => client.invalidateQueries({ queryKey: ['network-status'] }))
    await flush()
  }

  async function switchEntrance(beforeClick?: () => void) {
    vi.mocked(getVPNConnectionOptions).mockResolvedValue([{
      profileId: 'vpn-profile', profileRevision: 1, name: 'VPN fixture', siteId: 'site-1',
      networkSpaceId: 'space-1', mode: 'external_vpn', selectionPolicyId: 'policy-1',
      selectionPolicyRevision: 1, selectionStrategy: 'latency', available: true,
      allowManualSelection: true, reasonCode: '', candidates: [{
        gatewayId: 'new-gateway', name: 'New gateway', available: true, region: 'A',
        providerCode: 'isp', providerName: 'Test', reasonCode: '', priority: 1,
      }],
    }])
    vi.mocked(getVPNCurrentConnection).mockResolvedValue(null)
    await act(async () => root.render(
      <QueryClientProvider client={client}><ManagedVPNPanel /></QueryClientProvider>,
    ))
    await flush()
    await act(async () => {
      container.querySelector('[aria-label="接入点"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    await flush()
    const target = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent?.includes('New gateway'))
    await act(async () => target!.click())
    await flush()
    const button = container.querySelector<HTMLButtonElement>('.vpn-switch-actions .ant-btn-primary')
    expect(button?.textContent).toContain('确认切换')
    expect(button?.disabled).toBe(false)
    beforeClick?.()
    await act(async () => button?.click())
    await flush()
  }

  it.each(['network_changed_requires_reconnect', 'system_resume_requires_reconnect', 'vpn_health_changed'])(
    'requests one fresh authorized intent for %s after cleanup',
    async diagnostic => {
      let finishConnect: (status: NetworkServiceStatus) => void = () => undefined
      vi.mocked(connectNetwork).mockReturnValue(new Promise(resolve => { finishConnect = resolve }))
      await updateStatus({ ...connected, state: 'degraded', diagnostic: 'disconnect_incomplete' })
      expect(createVPNIntent).not.toHaveBeenCalled()

      await updateStatus({ ...disconnected, diagnostic })
      await updateStatus({ ...disconnected, diagnostic })
      expect(createVPNIntent).toHaveBeenCalledExactlyOnceWith({
        deviceId: 'enrolled-device', profileId: 'vpn-profile', selection: 'manual', gatewayId: 'chosen-gateway',
      })
      expect(connectNetwork).toHaveBeenCalledExactlyOnceWith({
        intentId: intent.intentId, intentToken: intent.token, requestId: expect.any(String),
        recoverySessionId: connected.sessionId,
      })
      expect(disconnectNetwork).not.toHaveBeenCalled()
      const replacement = { ...connected, sessionId: 'session-after' }
      vi.mocked(getNetworkStatus).mockResolvedValue(replacement)
      await act(async () => finishConnect(replacement))
      await flush()
      expect(useAppStore.getState().vpnRecovery).toMatchObject({ sessionId: 'session-after', attempts: 1 })
    },
  )

  it('waits for network restoration and retries only up to the profile limit', async () => {
    online.mockReturnValue(false)
    vi.mocked(connectNetwork).mockRejectedValue(new HostError(409, 'network_operation_failed', 'service unavailable'))
    await updateStatus(disconnected)
    expect(createVPNIntent).not.toHaveBeenCalled()
    expect(useAppStore.getState().vpnRecovery?.attempts).toBe(0)

    online.mockReturnValue(true)
    await updateStatus(disconnected)
    expect(connectNetwork).toHaveBeenCalledTimes(1)
    await updateStatus(disconnected)
    expect(connectNetwork).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 5_000)
    vi.mocked(createVPNIntent).mockResolvedValueOnce({ ...intent, intentId: 'second-intent', token: 'second-token' })
    await updateStatus(disconnected)
    expect(connectNetwork).toHaveBeenCalledTimes(2)
    expect(connectNetwork).toHaveBeenLastCalledWith(expect.objectContaining({ intentId: 'second-intent', intentToken: 'second-token' }))
    await flush()
    expect(useAppStore.getState().vpnRecovery).toBeNull()
  })

  it('waits for a fresh native presence heartbeat after wake', async () => {
    vi.mocked(connectNetwork).mockReturnValue(new Promise(() => undefined))
    await updateStatus({
      ...disconnected,
      diagnostic: 'vpn_recovery_waiting_for_presence',
      recoverySessionId: undefined,
      recoveryValidUntil: undefined,
    })
    expect(createVPNIntent).not.toHaveBeenCalled()
    expect(useAppStore.getState().vpnRecovery?.sessionId).toBe(connected.sessionId)

    await updateStatus({ ...disconnected, diagnostic: 'ui_presence_lost' })
    expect(connectNetwork).toHaveBeenCalledTimes(1)
  })

  it.each([
    { name: 'a stale signal', status: { ...disconnected, recoverySessionId: 'other-session' } },
    { name: 'expired authorization', status: { ...disconnected, recoveryValidUntil: '2026-12-17T08:59:00Z' } },
    { name: 'revocation', status: { ...disconnected, diagnostic: 'lease_revoked', recoverySessionId: undefined } },
    { name: 'a user disconnect', status: { ...disconnected, diagnostic: undefined, recoverySessionId: undefined } },
  ])('drops the recovery plan after $name', async ({ status }) => {
    await updateStatus(status)
    expect(createVPNIntent).not.toHaveBeenCalled()
    expect(useAppStore.getState().vpnRecovery).toBeNull()
  })

  it('stops when fresh authorization is denied', async () => {
    vi.mocked(createVPNIntent).mockRejectedValue(new ApiError(403, 'forbidden', 'denied'))
    await updateStatus(disconnected)
    await flush()
    expect(createVPNIntent).toHaveBeenCalledTimes(1)
    expect(connectNetwork).not.toHaveBeenCalled()
    expect(useAppStore.getState().vpnRecovery).toBeNull()
  })

  it.each([
    { name: 'logout', stop: () => app.clearSession() },
    { name: 'account switch', stop: () => app.commitSession({ ...session, user: { ...session.user, userId: 'replacement' } }) },
    { name: 'manual cancellation', stop: () => app.setVPNRecovery(null) },
  ])('drops an in-flight authorization on $name', async ({ stop }) => {
    let finishIntent: (result: typeof intent) => void = () => undefined
    vi.mocked(createVPNIntent).mockReturnValue(new Promise(resolve => { finishIntent = resolve }))
    await updateStatus(disconnected)
    expect(createVPNIntent).toHaveBeenCalledTimes(1)
    await act(async () => stop())
    await act(async () => finishIntent(intent))
    await flush()
    expect(connectNetwork).not.toHaveBeenCalled()
    expect(useAppStore.getState().vpnRecovery).toBeNull()
  })

  it.each(['refresh', 'removed', 'intent', 'expired'])('keeps the tunnel on failed switch preflight: %s', async failure => {
    const plan = useAppStore.getState().vpnRecovery
    await switchEntrance(() => {
      if (failure === 'refresh') vi.mocked(getVPNConnectionOptions).mockRejectedValueOnce(new Error('503'))
      if (failure === 'removed') vi.mocked(getVPNConnectionOptions).mockResolvedValueOnce([])
      if (failure === 'intent') vi.mocked(createVPNIntent).mockRejectedValueOnce(new Error('503'))
      if (failure === 'expired') vi.mocked(createVPNIntent).mockResolvedValueOnce({ ...intent, expiresAt: new Date().toISOString() })
    })
    expect(disconnectNetwork).not.toHaveBeenCalled()
    expect(useAppStore.getState().vpnRecovery).toBe(plan)
  })

  it('disconnects locally while offline without queuing a retry', async () => {
    vi.mocked(getVPNConnectionOptions).mockResolvedValue([])
    vi.mocked(getVPNCurrentConnection).mockResolvedValue(null)
    vi.mocked(disconnectNetwork).mockResolvedValue(disconnected)
    await act(async () => root.render(<QueryClientProvider client={client}><ManagedVPNPanel /></QueryClientProvider>))
    await flush()
    await act(async () => onlineManager.setOnline(false))
    await act(async () => container.querySelector<HTMLButtonElement>('.network-connect-button')!.click())
    await flush()
    expect(disconnectNetwork).toHaveBeenCalledOnce()
    expect(useAppStore.getState().vpnRecovery).toBeNull()
    await act(async () => onlineManager.setOnline(true))
    await flush()
    expect(disconnectNetwork).toHaveBeenCalledOnce()
    expect(createVPNIntent).not.toHaveBeenCalled()
  })

  it('requests new authorization for the previous route after a failed native switch', async () => {
    vi.mocked(disconnectNetwork).mockResolvedValue(disconnected)
    vi.mocked(connectNetwork).mockRejectedValueOnce(new Error('new gateway failed')).mockResolvedValueOnce(connected)
    await switchEntrance(() => vi.mocked(getNetworkStatus).mockResolvedValueOnce(disconnected))
    expect(createVPNIntent).toHaveBeenLastCalledWith({ deviceId: connected.deviceId, profileId: connected.profileId, selection: 'auto' })
    expect(connectNetwork).toHaveBeenCalledTimes(2)
    expect(useAppStore.getState().vpnRecovery?.sessionId).toBe(connected.sessionId)
  })

  it('reports both the switch error and the failure to verify the previous route', async () => {
    vi.mocked(disconnectNetwork).mockResolvedValueOnce(disconnected)
    vi.mocked(connectNetwork).mockRejectedValueOnce(new Error('switch failed first'))
    await switchEntrance(() => vi.mocked(getNetworkStatus).mockRejectedValueOnce(new Error('status read failed second')))
    expect(container.textContent).toContain('switch failed first')
    expect(container.textContent).toContain('status read failed second')
  })

  it('uses only fresh authorization to restore the previous route after slow cleanup', async () => {
    const cleanup = deferred<NetworkServiceStatus>()
    vi.mocked(createVPNIntent).mockResolvedValueOnce({ ...intent, token: 'expired', expiresAt: new Date(Date.now() + 2000).toISOString() })
    vi.mocked(disconnectNetwork).mockReturnValueOnce(cleanup.promise)
    vi.mocked(connectNetwork).mockResolvedValueOnce(connected)
    await switchEntrance(() => vi.mocked(getNetworkStatus).mockResolvedValue(disconnected))
    expect(disconnectNetwork).toHaveBeenCalledOnce()
    await flush(3000)
    await act(async () => cleanup.resolve(disconnected))
    await flush()
    expect(createVPNIntent).toHaveBeenCalledTimes(2)
    expect(createVPNIntent).toHaveBeenLastCalledWith({ deviceId: connected.deviceId, profileId: connected.profileId, selection: 'auto' })
    expect(connectNetwork).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ intentToken: intent.token }))
    expect(container.textContent).toContain('连接授权已过期')
  })

  it('shows an offline error during cleanup and leaves the previous route selected for manual reconnect', async () => {
    const cleanup = deferred<NetworkServiceStatus>()
    vi.mocked(disconnectNetwork).mockReturnValueOnce(cleanup.promise)
    await switchEntrance(() => vi.mocked(getNetworkStatus).mockResolvedValue(disconnected))
    await act(async () => onlineManager.setOnline(false))
    await act(async () => cleanup.resolve(disconnected))
    await flush()
    expect(connectNetwork).not.toHaveBeenCalled()
    expect(container.textContent).toContain('网络已离线')
    expect(container.querySelector('.vpn-auto-badge')).toBeTruthy()
    await act(async () => onlineManager.setOnline(true))
    await flush()
    expect(createVPNIntent).toHaveBeenCalledOnce()
  })

  it('does not forward an expired automatic recovery grant', async () => {
    vi.mocked(createVPNIntent).mockResolvedValueOnce({ ...intent, expiresAt: new Date().toISOString() })
    await updateStatus(disconnected)
    expect(createVPNIntent).toHaveBeenCalledOnce()
    expect(connectNetwork).not.toHaveBeenCalled()
  })

  it('stops a manual switch after sign-out starts during native cleanup', async () => {
    const cleanup = deferred<NetworkServiceStatus>()
    vi.mocked(disconnectNetwork).mockReturnValue(cleanup.promise)
    await switchEntrance()
    expect(disconnectNetwork).toHaveBeenCalledOnce()
    invalidateServerRequests()
    await act(async () => cleanup.resolve(disconnected))
    await flush()
    expect(createVPNIntent).toHaveBeenCalledOnce()
    expect(connectNetwork).not.toHaveBeenCalled()
    expect(client.getQueryData(['network-status'])).toEqual(connected)
  })

  it('discards a manual switch intent after a server switch', async () => {
    const nextIntent = deferred<typeof intent>()
    vi.mocked(disconnectNetwork).mockResolvedValue(disconnected)
    vi.mocked(createVPNIntent).mockReturnValue(nextIntent.promise)
    await switchEntrance()
    expect(createVPNIntent).toHaveBeenCalledOnce()
    const host = useAppStore.getState().host!
    await act(async () => app.setHost({ ...host, serverUrl: 'https://replacement.example' }))
    await act(async () => nextIntent.resolve(intent))
    await flush()
    expect(connectNetwork).not.toHaveBeenCalled()
  })

  it('discards a late native result even after signing back in to the same account', async () => {
    const nativeConnect = deferred<NetworkServiceStatus>()
    vi.mocked(disconnectNetwork).mockResolvedValue(disconnected)
    vi.mocked(connectNetwork).mockReturnValue(nativeConnect.promise)
    await switchEntrance()
    expect(connectNetwork).toHaveBeenCalledOnce()
    const currentStatus = { ...connected, sessionId: 'new-login-vpn-session' }
    await act(async () => {
      app.clearSession()
      app.commitSession(session)
      client.setQueryData(['network-status'], currentStatus)
    })
    await act(async () => nativeConnect.resolve({ ...connected, sessionId: 'superseded-session' }))
    await flush()
    expect(client.getQueryData(['network-status'])).toEqual(currentStatus)
    expect(useAppStore.getState().vpnRecovery).toBeNull()
  })

  it('continues a manual switch across a successful token refresh', async () => {
    const nextIntent = deferred<typeof intent>()
    vi.mocked(disconnectNetwork).mockResolvedValue(disconnected)
    vi.mocked(createVPNIntent).mockReturnValue(nextIntent.promise)
    vi.mocked(connectNetwork).mockResolvedValue(connected)
    await switchEntrance()
    await act(async () => app.commitSession({ ...session, accessToken: 'refreshed-fixture-token' }))
    await act(async () => nextIntent.resolve(intent))
    await flush()
    expect(connectNetwork).toHaveBeenCalledOnce()
  })
})
