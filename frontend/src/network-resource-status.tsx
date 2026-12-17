import { Button } from 'antd'
import { useLayoutEffect, useRef, useState } from 'react'
import { ApiError, getPortalBootstrap } from '@/api'
import { useText } from '@/i18n'
import { useAppStore } from '@/store'

const requestTimeoutMs = 8_000
const observationLifetimeMs = 60_000

type Result = {
  status: 'unverified' | 'pending' | 'reachable' | 'failed' | 'timeout' | 'denied'
  checkedAt?: number
}

export function NetworkResourceStatus({ pathScope }: { pathScope: string }) {
  const text = useText()
  const locale = useAppStore((state) => state.locale)
  const sessionToken = useAppStore((state) => state.session?.accessToken)
  const hasPermission = useAppStore((state) =>
    state.bootstrap?.permissionSnapshot.permissionKeys.includes('identity.portal.view') ?? false,
  )
  const canCheck = Boolean(sessionToken && hasPermission)
  const [result, setResult] = useState<Result>({ status: 'unverified' })
  const request = useRef<AbortController | null>(null)
  const timer = useRef<number | undefined>(undefined)

  useLayoutEffect(() => {
    function cancel() {
      const current = request.current
      request.current = null
      current?.abort()
      window.clearTimeout(timer.current)
    }
    function reset() {
      cancel()
      setResult({ status: 'unverified' })
    }
    reset()
    window.addEventListener('online', reset)
    window.addEventListener('offline', reset)
    return () => {
      cancel()
      window.removeEventListener('online', reset)
      window.removeEventListener('offline', reset)
    }
  }, [pathScope, sessionToken, canCheck])

  async function checkDirectory() {
    if (!canCheck || request.current) return
    const controller = new AbortController()
    request.current = controller
    setResult({ status: 'pending' })
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      request.current = null
      controller.abort()
      setResult({ status: 'timeout' })
    }, requestTimeoutMs)

    const finish = (status: Result['status']) => {
      if (request.current !== controller) return
      request.current = null
      window.clearTimeout(timer.current)
      setResult(status === 'unverified' ? { status } : { status, checkedAt: Date.now() })
      if (status !== 'unverified') {
        timer.current = window.setTimeout(() => setResult({ status: 'unverified' }), observationLifetimeMs)
      }
    }
    try {
      await getPortalBootstrap({ cache: 'no-store', signal: controller.signal })
      finish('reachable')
    } catch (error) {
      if (error instanceof ApiError && error.code === 'session_changed') {
        finish('unverified')
      } else {
        finish(error instanceof ApiError && (error.status === 401 || error.status === 403) ? 'denied' : 'failed')
      }
    }
  }

  const status = canCheck ? result.status : 'denied'
  const statusText = {
    unverified: text.networkResourceUnverified,
    pending: text.networkResourceChecking,
    reachable: text.networkResourceReachable,
    failed: text.networkResourceFailed,
    timeout: text.networkResourceTimedOut,
    denied: text.networkResourceForbidden,
  }[status]
  const checked = canCheck && result.checkedAt ? new Date(result.checkedAt) : null

  return (
    <div>
      <dt>{text.networkResourceReachability}</dt>
      <dd aria-live="polite">
        {text.networkResourceDirectory} · <span className={status === 'reachable' ? 'network-resource-reachable' : undefined}>{statusText}</span>
        {checked ? (
          <span className="network-status-detail">
            {text.networkResourceCheckedAt} <time dateTime={checked.toISOString()}>{checked.toLocaleString(locale === 'zh_CN' ? 'zh-CN' : 'en-US')}</time>
          </span>
        ) : null}
      </dd>
      <dd className="network-status-detail">{text.networkResourceDirectoryScope}</dd>
      {canCheck ? (
        <dd>
          <Button onClick={() => void checkDirectory()} loading={status === 'pending'} size="small">{text.networkResourceCheck}</Button>
        </dd>
      ) : null}
    </div>
  )
}
