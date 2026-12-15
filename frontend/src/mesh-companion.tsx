import { useEffect, useMemo, useState } from 'react'
import { CloseOutlined, EnvironmentOutlined, ExportOutlined, SearchOutlined } from '@ant-design/icons'
import { Alert, Button, Input, Spin, Tooltip } from 'antd'
import { useMutation, useQuery } from '@tanstack/react-query'
import { getBootstrap, restoreSession } from '@/api'
import { useText } from '@/i18n'
import { useSpaceText } from '@/i18n/space-i18n'
import {
  focusMainWindow,
  getHostState,
  hideCompanionWindow,
  openMeshInboxWindow,
} from '@/native/host'
import { useSpacePeopleIndex } from '@/space/use-space-people-index'
import { selectAssistantOwner, useAppStore } from '@/store'
import { meshApi } from './assistant-mesh-api'
import './companion.css'
import './space/space.css'

export function MeshCompanion() {
  const text = useText()
  const spaceText = useSpaceText()
  const owner = useAppStore(selectAssistantOwner)
  const userId = useAppStore((state) => state.bootstrap?.currentUser.userId)
  const canAccessPortal = useAppStore((state) =>
    Boolean(state.bootstrap?.permissionSnapshot.permissionKeys?.includes('identity.portal.view')),
  )
  const host = useAppStore((state) => state.host)
  const [quickQuery, setQuickQuery] = useState('')
  const [quickActive, setQuickActive] = useState(false)

  useEffect(() => {
    document.documentElement.dataset.surface = 'companion'
    return () => {
      if (window.location.pathname !== '/companion') {
        delete document.documentElement.dataset.surface
      }
    }
  }, [])

  const session = useQuery({
    queryKey: ['mesh-companion-session'],
    queryFn: async () => {
      const store = useAppStore.getState()
      store.setHost(await getHostState())
      const restored = await restoreSession()
      if (!restored) return false
      store.commitSession(restored, await getBootstrap())
      return true
    },
    retry: false,
  })
  const inbox = useQuery({
    queryKey: ['mesh-companion-inbox', owner],
    queryFn: () => meshApi.inquiries('inbox'),
    enabled: session.data === true && Boolean(owner && userId),
    refetchInterval: 8_000,
    retry: false,
  })
  const open = useMutation({ mutationFn: openMeshInboxWindow, retry: false })
  const hide = useMutation({ mutationFn: hideCompanionWindow, retry: false })
  const focusSpace = useMutation({
    mutationFn: (targetPath: string) => focusMainWindow(targetPath),
    retry: false,
  })
  const spaceIndex = useSpacePeopleIndex(
    session.data === true && canAccessPortal && (quickActive || quickQuery.trim().length > 0),
  )
  const quickMatches = useMemo(
    () => (quickQuery.trim() ? spaceIndex.search(quickQuery, 6) : []),
    [quickQuery, spaceIndex],
  )

  const pendingItems = inbox.isSuccess
    ? inbox.data.filter((item) => item.ownerId === userId && item.status === 'pending')
    : []
  const pendingCount = pendingItems.length
  const isLoading = session.isPending || (session.data === true && inbox.isPending)

  return (
    <div className="companion-shell" data-platform={host?.app.platform}>
      <main aria-label={text.companionTitle} className="companion-card soha-glass-chrome">
        <header className="companion-header">
          <div className="companion-brand">
            <img alt="" aria-hidden="true" src="/logo.svg" />
            <strong>{text.companionTitle}</strong>
          </div>
          <div className="companion-header-actions">
            <Tooltip placement="bottom" title={text.companionOpenMain}>
              <Button
                aria-label={text.companionOpenMain}
                className="companion-icon-btn"
                icon={<ExportOutlined />}
                loading={open.isPending}
                onClick={() => open.mutate()}
                size="small"
                type="text"
              />
            </Tooltip>
            <Tooltip placement="bottom" title={text.companionHide}>
              <Button
                aria-label={text.companionHide}
                className="companion-icon-btn"
                icon={<CloseOutlined />}
                loading={hide.isPending}
                onClick={() => hide.mutate()}
                size="small"
                type="text"
              />
            </Tooltip>
          </div>
        </header>

        <div className="companion-body">
          {session.data === true && canAccessPortal ? (
            <div className="companion-quick-find">
              <Input
                allowClear
                aria-label={spaceText.companionQuickFindPlaceholder}
                onChange={(event) => setQuickQuery(event.target.value)}
                onFocus={() => setQuickActive(true)}
                placeholder={spaceText.companionQuickFindPlaceholder}
                prefix={<SearchOutlined />}
                size="small"
                value={quickQuery}
              />
              {quickQuery.trim() ? (
                <ul className="companion-quick-results" role="listbox">
                  {quickMatches.length === 0 ? (
                    <li style={{ padding: '6px 8px', fontSize: 12, opacity: 0.65 }}>
                      {spaceIndex.isLoading ? spaceText.loadingFloors : spaceText.searchEmpty}
                    </li>
                  ) : (
                    quickMatches.map((entry) => (
                      <li key={`${entry.floorId}-${entry.seatId}`}>
                        <button
                          className="companion-quick-result-btn"
                          onClick={() => {
                            const target = `/space?locateUserId=${encodeURIComponent(entry.userId)}&name=${encodeURIComponent(entry.displayName)}`
                            focusSpace.mutate(target)
                            setQuickQuery('')
                          }}
                          role="option"
                          type="button"
                        >
                          <span>
                            <EnvironmentOutlined style={{ marginRight: 5 }} />
                            {entry.displayName}
                          </span>
                          <span className="companion-quick-result-seat">
                            {entry.floorName} · {entry.seatLabel}
                          </span>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              ) : null}
            </div>
          ) : null}

          {isLoading ? (
            <div className="companion-loading">
              <Spin size="small" />
            </div>
          ) : null}

          {session.isError ? (
            <Alert showIcon title={text.companionConnectError} type="error" />
          ) : null}

          {session.data === false ? (
            <div className="companion-empty-state">
              <span>{text.companionSignInPrompt}</span>
            </div>
          ) : null}

          {inbox.isError ? (
            <Alert showIcon title={text.companionInboxError} type="warning" />
          ) : null}

          {pendingCount > 0 ? (
            <>
              <div className="companion-summary-card">
                <div className="companion-summary-copy">
                  <strong>
                    {pendingCount === 1
                      ? text.companionPendingSingle
                      : `${pendingCount} ${text.companionPendingMulti}`}
                  </strong>
                  <span>{text.homePendingSubtitle}</span>
                </div>
                <span className="companion-count-badge tabular-nums">
                  {pendingCount}
                </span>
              </div>
              <ul className="companion-inquiry-list">
                {pendingItems.slice(0, 3).map((item) => (
                  <li className="companion-inquiry-item" key={item.id}>
                    <strong>{item.callerName || item.callerId || text.navAssistant}</strong>
                    {item.question ? <small>{item.question}</small> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : inbox.isSuccess ? (
            <div className="companion-empty-state">
              <span>{text.companionEmpty}</span>
            </div>
          ) : null}

          {open.isError ? (
            <Alert showIcon title={text.companionMainUnavailable} type="error" />
          ) : null}
        </div>

        {pendingCount > 0 ? (
          <footer className="companion-footer">
            <Button
              block
              loading={open.isPending}
              onClick={() => open.mutate()}
              type="primary"
            >
              {text.companionOpenInbox}
            </Button>
          </footer>
        ) : null}
      </main>
    </div>
  )
}
