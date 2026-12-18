import { useEffect } from 'react'
import { onlineManager, useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, createVPNIntent, vpnIntentValid } from '@/api'
import { connectNetwork, getNetworkStatus, HostError } from '@/native/host'
import { networkChoiceScope } from '@/network-choice-preferences'
import { useAppStore, type VPNRecoveryPlan } from '@/store'
import type { NetworkServiceStatus } from '@/types'

export function vpnRecoveryScope(state: ReturnType<typeof useAppStore.getState>): string {
  return networkChoiceScope(
    state.host?.serverUrl ?? '',
    state.host?.app.deviceId ?? '',
    state.session?.user.userId ?? '',
  )
}

export function createVPNRecoveryPlan(
  scope: string,
  profileId: string,
  selection: string,
  status: NetworkServiceStatus,
): VPNRecoveryPlan | null {
  if (!scope || !status.failoverOnDisconnect || !status.sessionId || !status.deviceId ||
      status.state !== 'connected' || status.profileId !== profileId) return null

  return {
    scope,
    deviceId: status.deviceId,
    sessionId: status.sessionId,
    profileId,
    selection,
    max: Math.max(1, Math.min(5, status.maxAttempts || 1)),
    cooldown: Math.max(5, Math.min(300, status.retryCooldownSeconds || 30)),
    attempts: 0,
    nextAt: 0,
  }
}

export function canRecoverVPN(plan: VPNRecoveryPlan, status: NetworkServiceStatus): boolean {
  return status.state === 'disconnected' && !status.sessionId && status.failoverOnDisconnect === true &&
    status.deviceId === plan.deviceId && status.profileId === plan.profileId &&
    status.recoverySessionId === plan.sessionId && Date.parse(status.recoveryValidUntil ?? '') > Date.now()
}

export function awaitingVPNPresence(plan: VPNRecoveryPlan, status: NetworkServiceStatus): boolean {
  return status.state === 'disconnected' && !status.sessionId && status.deviceId === plan.deviceId &&
    status.diagnostic === 'vpn_recovery_waiting_for_presence'
}

function recoveryIsCurrent(plan: VPNRecoveryPlan): boolean {
  const state = useAppStore.getState()
  return state.vpnRecovery === plan && vpnRecoveryScope(state) === plan.scope
}

function temporaryRecoveryError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.code === 'network_error' || error.status === 429 ||
      (error.status >= 500 && error.status < 600 && error.code !== 'response_contract_mismatch')
  }
  if (error instanceof HostError) {
    return error.code === 'host_unavailable' || error.status === 503 ||
      (error.status === 409 && error.code === 'network_operation_failed')
  }
  return false
}

export function VPNRecovery() {
  const plan = useAppStore(state => state.vpnRecovery)
  const setPlan = useAppStore(state => state.setVPNRecovery)
  const scope = useAppStore(vpnRecoveryScope)
  const platform = useAppStore(state => state.host?.app.platform)
  const client = useQueryClient()
  const operations = useIsMutating({ mutationKey: ['vpn-connect'] })
  const status = useQuery({
    queryKey: ['network-status'],
    queryFn: getNetworkStatus,
    enabled: Boolean(plan && plan.scope === scope && (platform === 'windows' || platform === 'darwin')),
    networkMode: 'always',
    refetchInterval: 5_000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    retry: false,
  })
  const { mutate } = useMutation({
    mutationKey: ['vpn-connect'],
    networkMode: 'always',
    mutationFn: async (attempt: VPNRecoveryPlan) => {
      const canSubmit = () => {
        const state = client.getQueryState<NetworkServiceStatus>(['network-status'])
        return recoveryIsCurrent(attempt) && state?.status === 'success' && state.data &&
          canRecoverVPN(attempt, state.data)
      }
      if (!canSubmit()) return

      const intent = await createVPNIntent({
        deviceId: attempt.deviceId,
        profileId: attempt.profileId,
        selection: attempt.selection === 'auto' ? 'auto' : 'manual',
        ...(attempt.selection === 'auto' ? {} : { gatewayId: attempt.selection }),
      })
      if (!canSubmit()) return
      if (!onlineManager.isOnline() || !navigator.onLine || !vpnIntentValid(intent)) {
        throw new ApiError(0, 'network_error', 'VPN authorization unavailable')
      }

      return connectNetwork({
        intentId: intent.intentId,
        intentToken: intent.token,
        requestId: crypto.randomUUID(),
        recoverySessionId: attempt.sessionId,
      })
    },
    onSuccess: (result, attempt) => {
      if (!result || !recoveryIsCurrent(attempt)) return
      client.setQueryData(['network-status'], result)
      const next = createVPNRecoveryPlan(attempt.scope, attempt.profileId, attempt.selection, result)
      // Retain the attempt count if the replacement tunnel drops again before the cooldown.
      setPlan(next ? { ...next, attempts: attempt.attempts, nextAt: Date.now() + next.cooldown * 1_000 } : null)
    },
    onError: (error, attempt) => {
      if (!recoveryIsCurrent(attempt)) return
      if (attempt.attempts < attempt.max && temporaryRecoveryError(error)) {
        setPlan({ ...attempt, nextAt: Date.now() + attempt.cooldown * 1_000 })
      } else {
        setPlan(null)
      }
    },
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['network-status'] }),
        client.invalidateQueries({ queryKey: ['vpn-current'] }),
      ])
    },
  })

  useEffect(() => {
    if (!plan || useAppStore.getState().vpnRecovery !== plan) return
    if (scope !== plan.scope || (platform !== 'windows' && platform !== 'darwin')) {
      setPlan(null)
      return
    }

    const observed = status.data
    if (operations || !status.isSuccess || status.isFetching || !observed) return
    if (observed.deviceId !== plan.deviceId || observed.state === 'awaiting_enrollment') {
      setPlan(null)
      return
    }
    if (observed.sessionId && observed.sessionId !== plan.sessionId) {
      setPlan(null)
      return
    }

    const now = Date.now()
    if (observed.sessionId) {
      if (observed.failoverOnDisconnect === false) setPlan(null)
      else if (observed.state === 'connected' && plan.attempts && now >= plan.nextAt) {
        setPlan({ ...plan, attempts: 0, nextAt: 0 })
      }
      return
    }

    if (observed.state === 'connecting' || awaitingVPNPresence(plan, observed) ||
        (observed.state === 'degraded' && observed.diagnostic === 'disconnect_incomplete')) return
    if (!canRecoverVPN(plan, observed) || plan.attempts >= plan.max) {
      setPlan(null)
      return
    }
    if (!navigator.onLine || now < plan.nextAt) return

    const attempt = { ...plan, attempts: plan.attempts + 1, nextAt: now + plan.cooldown * 1_000 }
    setPlan(attempt)
    mutate(attempt)
  }, [mutate, operations, plan, platform, scope, setPlan, status.data, status.dataUpdatedAt, status.isFetching, status.isSuccess])

  return null
}
