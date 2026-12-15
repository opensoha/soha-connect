import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftOutlined,
  CheckOutlined,
  CloseOutlined,
  FilterOutlined,
  LinkOutlined,
  MessageOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import { Alert, App, Badge, Button, Empty, Input, Popover, Segmented, Skeleton, Space, Tag, Tooltip } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import {
  ApiError,
  buildWebPortalPathURL,
  decidePortalInboxItem,
  listPortalInboxItems,
} from '@/api'
import { openGlobalSearch } from '@/components/command-palette'
import { type Text, useText } from '@/i18n'
import { openBrowserURL } from '@/native/host'
import { Page } from '@/pages'
import { LocatePersonButton } from '@/space/locate-person-button'
import { useAppStore } from '@/store'
import type {
  PortalInboxCategory,
  PortalInboxCounts,
  PortalInboxDecisionAction,
  PortalInboxDecisionInput,
  PortalInboxItem,
  PortalInboxView,
} from '@/types'

const categoryOrder: readonly PortalInboxCategory[] = [
  'delivery',
  'app_hosting',
  'network_access',
  'heya',
  'ai_gateway',
]

const WIDE_INBOX_BREAKPOINT = 1120

function useWideInboxViewport(): boolean {
  const [wide, setWide] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= WIDE_INBOX_BREAKPOINT : true,
  )
  useEffect(() => {
    const onResize = () => setWide(window.innerWidth >= WIDE_INBOX_BREAKPOINT)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return wide
}

function categoryLabel(category: PortalInboxCategory, text: Text): string {
  switch (category) {
    case 'delivery':
      return text.inboxCategoryDelivery
    case 'app_hosting':
      return text.inboxCategoryAppHosting
    case 'network_access':
      return text.inboxCategoryNetworkAccess
    case 'heya':
      return text.inboxCategoryHeya
    case 'ai_gateway':
      return text.inboxCategoryAIGateway
  }
}

function categoryCount(category: PortalInboxCategory, counts?: PortalInboxCounts): number {
  if (!counts) return 0
  switch (category) {
    case 'delivery':
      return counts.delivery
    case 'app_hosting':
      return counts.appHosting
    case 'network_access':
      return counts.networkAccess
    case 'heya':
      return counts.heya
    case 'ai_gateway':
      return counts.aiGateway
  }
}

function statusMeta(status: PortalInboxItem['status'], text: Text): { label: string; color: string } {
  switch (status) {
    case 'pending':
      return { label: text.inboxStatusPending, color: 'processing' }
    case 'approved':
      return { label: text.inboxStatusApproved, color: 'success' }
    case 'rejected':
      return { label: text.inboxStatusRejected, color: 'error' }
    case 'replied':
      return { label: text.inboxStatusReplied, color: 'cyan' }
    case 'invalidated':
      return { label: text.inboxStatusInvalidated, color: 'default' }
    case 'expired':
      return { label: text.inboxStatusExpired, color: 'warning' }
  }
}

function priorityMeta(priority: PortalInboxItem['priority'], text: Text): { label: string; color?: string } {
  switch (priority) {
    case 'urgent':
      return { label: text.inboxPriorityUrgent, color: 'error' }
    case 'high':
      return { label: text.inboxPriorityHigh, color: 'warning' }
    case 'normal':
      return { label: text.inboxPriorityNormal }
  }
}

function riskMeta(risk: NonNullable<PortalInboxItem['riskLevel']>, text: Text): { label: string; color?: string } {
  switch (risk) {
    case 'critical':
      return { label: text.inboxRiskCritical, color: 'error' }
    case 'high':
      return { label: text.inboxRiskHigh, color: 'error' }
    case 'medium':
      return { label: text.inboxRiskMedium, color: 'warning' }
    case 'low':
      return { label: text.inboxRiskLow }
  }
}

type DraftState = {
  itemId: string
  decision: Exclude<PortalInboxDecisionAction, 'approve'>
  value: string
}

export function InboxPage() {
  const { message } = App.useApp()
  const text = useText()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const wide = useWideInboxViewport()
  const initialView = searchParams.get('view')
  const initialCategory = searchParams.get('category')
  const [view, setView] = useState<PortalInboxView>(() =>
    initialView === 'submitted' || initialView === 'all' ? initialView : 'actionable',
  )
  const [category, setCategory] = useState<'' | PortalInboxCategory>(() =>
    initialCategory === 'delivery' ||
    initialCategory === 'app_hosting' ||
    initialCategory === 'network_access' ||
    initialCategory === 'heya' ||
    initialCategory === 'ai_gateway'
      ? initialCategory
      : '',
  )
  const [search, setSearch] = useState(() => searchParams.get('q') || '')
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false)
  const [draft, setDraft] = useState<DraftState | null>(null)
  const [selectedId, setSelectedId] = useState<string>(() => searchParams.get('id') || '')
  const [narrowDetailOpen, setNarrowDetailOpen] = useState<boolean>(() => Boolean(searchParams.get('id')))

  useEffect(() => {
    const qParam = searchParams.get('q')
    const idParam = searchParams.get('id')
    if (qParam !== null) setSearch(qParam)
    if (idParam) {
      setSelectedId(idParam)
      if (!wide) setNarrowDetailOpen(true)
    }
  }, [searchParams, wide])
  const listScrollRef = useRef<HTMLDivElement>(null)
  const savedListScrollTop = useRef(0)

  const serverURL = useAppStore((state) => state.host?.serverUrl)
  const currentUserId = useAppStore(
    (state) => state.bootstrap?.currentUser.userId || state.session?.user.userId,
  )
  const permissionKeys = useAppStore(
    (state) => state.bootstrap?.permissionSnapshot.permissionKeys,
  )
  const canAccessPortal = Boolean(permissionKeys?.includes('identity.portal.view'))

  const queryParams = useMemo(
    () => ({
      view,
      category: category || undefined,
      query: search.trim() || undefined,
      limit: 50,
    }),
    [view, category, search],
  )

  const inbox = useQuery({
    queryKey: ['portal', 'inbox', queryParams],
    queryFn: () => listPortalInboxItems(queryParams),
    enabled: canAccessPortal,
    retry: false,
  })

  const decideMutation = useMutation({
    mutationFn: ({ itemId, input }: { itemId: string; input: PortalInboxDecisionInput }) =>
      decidePortalInboxItem(itemId, input),
    onSuccess: (result) => {
      setDraft(null)
      if (result.decision === 'approve') message.success(text.inboxDecisionApproved)
      else if (result.decision === 'reject') message.success(text.inboxDecisionRejected)
      else message.success(text.inboxDecisionReplied)
      void queryClient.invalidateQueries({ queryKey: ['portal', 'inbox'] })
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : text.inboxDecisionFailed)
    },
  })

  const pendingItem = decideMutation.isPending
    ? { itemId: decideMutation.variables?.itemId, decision: decideMutation.variables?.input.decision }
    : null

  const openWebPath = (targetPath: string) => {
    if (!serverURL) {
      message.error(text.offlineHelp)
      return
    }
    try {
      const targetURL = buildWebPortalPathURL(serverURL, targetPath)
      void openBrowserURL(targetURL).catch(() => message.error(text.offlineHelp))
    } catch {
      message.error(text.offlineHelp)
    }
  }

  const submitApprove = (item: PortalInboxItem) => {
    decideMutation.mutate({
      itemId: item.id,
      input: {
        decision: 'approve',
        ...(item.expectedDigest ? { expectedDigest: item.expectedDigest } : {}),
      },
    })
  }

  const submitDraft = (item: PortalInboxItem) => {
    if (!draft || draft.itemId !== item.id) return
    const content = draft.value.trim()
    if (draft.decision === 'reject' && item.requiresReasonOnReject && !content) {
      message.warning(text.inboxReasonRequired)
      return
    }
    if (draft.decision === 'reply' && !content) {
      message.warning(text.inboxReplyRequired)
      return
    }
    const input: PortalInboxDecisionInput =
      draft.decision === 'reply'
        ? {
            decision: 'reply',
            replyContent: content,
            ...(item.expectedDigest ? { expectedDigest: item.expectedDigest } : {}),
          }
        : {
            decision: 'reject',
            ...(content ? { reason: content } : {}),
            ...(item.expectedDigest ? { expectedDigest: item.expectedDigest } : {}),
          }
    decideMutation.mutate({ itemId: item.id, input })
  }

  const items = useMemo(() => inbox.data?.items || [], [inbox.data?.items])
  const effectiveSelected = useMemo(() => {
    if (!items.length) return null
    return items.find((item) => item.id === selectedId) ?? items[0]
  }, [items, selectedId])

  const openItem = (item: PortalInboxItem) => {
    savedListScrollTop.current = listScrollRef.current?.scrollTop ?? 0
    setSelectedId(item.id)
    setDraft(null)
    if (!wide) setNarrowDetailOpen(true)
  }

  const backToList = () => {
    setNarrowDetailOpen(false)
    window.requestAnimationFrame(() => {
      if (listScrollRef.current) {
        listScrollRef.current.scrollTop = savedListScrollTop.current
      }
    })
  }

  if (!canAccessPortal) {
    return (
      <Page description={text.inboxDescription} title={text.inbox}>
        <Alert showIcon title={text.inboxNoAccess} type="warning" />
      </Page>
    )
  }

  const counts = inbox.data?.counts
  const degradedSources = inbox.data?.degradedSources || []
  const emptyDescription =
    view === 'submitted'
      ? text.inboxEmptySubmitted
      : view === 'all'
        ? text.inboxEmptyAll
        : text.inboxEmptyActionable

  const renderDetailPanel = (item: PortalInboxItem) => {
    const status = statusMeta(item.status, text)
    const priority = priorityMeta(item.priority, text)
    const risk = item.riskLevel ? riskMeta(item.riskLevel, text) : null
    const ownRequest = Boolean(
      currentUserId && item.requesterId && item.requesterId === currentUserId,
    )
    const actionable = item.status === 'pending' && !ownRequest
    const canApprove = actionable && item.canApprove
    const canReject = actionable && item.canReject
    const canReply = actionable && Boolean(item.canReply)
    const isMutatingThis = pendingItem?.itemId === item.id
    const itemDraft = draft?.itemId === item.id ? draft : null

    return (
      <article className="inbox-detail-panel soha-solid-surface" key={item.id}>
        {!wide && narrowDetailOpen ? (
          <div className="inbox-detail-backbar">
            <Button
              icon={<ArrowLeftOutlined />}
              onClick={backToList}
              size="small"
              type="text"
            >
              {text.inboxBackToList}
            </Button>
          </div>
        ) : null}

        <div className="inbox-card-header">
          <div className="inbox-card-tags">
            <Tag>{categoryLabel(item.category, text)}</Tag>
            <Tag color={status.color}>{status.label}</Tag>
            {item.priority !== 'normal' ? <Tag color={priority.color}>{priority.label}</Tag> : null}
            {risk ? <Tag color={risk.color}>{risk.label}</Tag> : null}
          </div>
          <Button
            icon={<LinkOutlined />}
            onClick={() => openWebPath(item.targetPath)}
            size="small"
            type="link"
          >
            {text.inboxOpenInBrowser}
          </Button>
        </div>

        <h2 className="inbox-detail-title">{item.title}</h2>
        {item.summary ? <p className="inbox-detail-summary">{item.summary}</p> : null}

        <dl className="inbox-detail-meta">
          {item.requesterName || item.requesterId ? (
            <div>
              <dt>{text.inboxRequester}</dt>
              <dd style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span>{item.requesterName || item.requesterId}</span>
                {item.requesterId ? (
                  <LocatePersonButton
                    displayName={item.requesterName}
                    fromPath={(() => {
                      const params = new URLSearchParams()
                      if (view !== 'actionable') params.set('view', view)
                      if (category) params.set('category', category)
                      if (search.trim()) params.set('q', search.trim())
                      params.set('id', item.id)
                      return `/inbox?${params.toString()}`
                    })()}
                    kind="requester"
                    returnLabel={text.navInbox}
                    size="small"
                    type="link"
                    userId={item.requesterId}
                  />
                ) : null}
              </dd>
            </div>
          ) : null}
          {item.resourceName ? (
            <div>
              <dt>{text.inboxResource}</dt>
              <dd>{item.resourceName}</dd>
            </div>
          ) : null}
          {item.environmentOrScope ? (
            <div>
              <dt>{text.inboxScope}</dt>
              <dd>{item.environmentOrScope}</dd>
            </div>
          ) : null}
        </dl>

        {canApprove || canReject || canReply ? (
          <div className="inbox-card-actions">
            {itemDraft ? (
              <div className="inbox-draft-box">
                <Input.TextArea
                  aria-label={
                    itemDraft.decision === 'reply'
                      ? text.inboxReplyPlaceholder
                      : text.inboxReasonPlaceholder
                  }
                  autoSize={{ minRows: 2, maxRows: 4 }}
                  onChange={(event) => setDraft({ ...itemDraft, value: event.target.value })}
                  placeholder={
                    itemDraft.decision === 'reply'
                      ? text.inboxReplyPlaceholder
                      : text.inboxReasonPlaceholder
                  }
                  value={itemDraft.value}
                />
                <Space size={8}>
                  <Button
                    danger={itemDraft.decision === 'reject'}
                    loading={isMutatingThis}
                    onClick={() => submitDraft(item)}
                    size="small"
                    type="primary"
                  >
                    {text.inboxSubmitDecision}
                  </Button>
                  <Button disabled={isMutatingThis} onClick={() => setDraft(null)} size="small">
                    {text.cancel}
                  </Button>
                </Space>
              </div>
            ) : (
              <Space size={8} wrap>
                {canApprove ? (
                  <Button
                    disabled={decideMutation.isPending && !isMutatingThis}
                    icon={<CheckOutlined />}
                    loading={isMutatingThis && pendingItem?.decision === 'approve'}
                    onClick={() => submitApprove(item)}
                    size="small"
                    type="primary"
                  >
                    {text.inboxApprove}
                  </Button>
                ) : null}
                {canReject ? (
                  <Button
                    danger
                    disabled={decideMutation.isPending}
                    icon={<CloseOutlined />}
                    onClick={() => setDraft({ itemId: item.id, decision: 'reject', value: '' })}
                    size="small"
                  >
                    {text.inboxReject}
                  </Button>
                ) : null}
                {canReply ? (
                  <Button
                    disabled={decideMutation.isPending}
                    icon={<MessageOutlined />}
                    onClick={() => setDraft({ itemId: item.id, decision: 'reply', value: '' })}
                    size="small"
                  >
                    {text.inboxReply}
                  </Button>
                ) : null}
              </Space>
            )}
          </div>
        ) : null}
      </article>
    )
  }

  return (
    <Page description={text.inboxDescription} layout="canvas" title={text.inbox}>
      <div className="inbox-workspace">
      <div className="inbox-toolbar">
        <div className="inbox-toolbar-row">
          <Segmented
            aria-label={text.inbox}
            onChange={(next) => {
              setDraft(null)
              setNarrowDetailOpen(false)
              setView(next as PortalInboxView)
            }}
            options={[
              {
                label: counts
                  ? `${text.inboxViewActionable} (${counts.totalActionable})`
                  : text.inboxViewActionable,
                value: 'actionable',
              },
              {
                label: counts
                  ? `${text.inboxViewSubmitted} (${counts.submittedPending})`
                  : text.inboxViewSubmitted,
                value: 'submitted',
              },
              { label: text.inboxViewAll, value: 'all' },
            ]}
            value={view}
          />
          <div className="inbox-toolbar-actions">
            {search.trim() ? (
              <Tag
                closable
                onClose={() => {
                  setSearch('')
                  const next = new URLSearchParams(searchParams)
                  next.delete('q')
                  setSearchParams(next, { replace: true })
                }}
              >
                {text.searchFilterActive}: {search}
              </Tag>
            ) : null}
            {category ? (
              <Tag closable onClose={() => setCategory('')}>
                {categoryLabel(category, text)}
              </Tag>
            ) : null}
            <Popover
              content={
                <div aria-label={text.category} className="inbox-categories" role="group">
                  <Button
                    aria-pressed={category === ''}
                    onClick={() => {
                      setCategory('')
                      setFilterPopoverOpen(false)
                    }}
                    size="small"
                    type={category === '' ? 'primary' : 'default'}
                  >
                    {text.inboxCategoryAll}
                  </Button>
                  {categoryOrder.map((key) => {
                    const count = categoryCount(key, counts)
                    return (
                      <Button
                        aria-pressed={category === key}
                        className="tabular-nums"
                        key={key}
                        onClick={() => {
                          setCategory(key)
                          setFilterPopoverOpen(false)
                        }}
                        size="small"
                        type={category === key ? 'primary' : 'default'}
                      >
                        {categoryLabel(key, text)}
                        {count > 0 ? ` (${count})` : ''}
                      </Button>
                    )
                  })}
                </div>
              }
              onOpenChange={setFilterPopoverOpen}
              open={filterPopoverOpen}
              placement="bottomRight"
              trigger="click"
            >
              <Tooltip title={text.inboxFilterTooltip}>
                <Badge dot={Boolean(category)}>
                  <Button
                    aria-label={text.inboxFilterTooltip}
                    icon={<FilterOutlined />}
                    shape="round"
                    size="small"
                    type={category ? 'primary' : 'default'}
                  />
                </Badge>
              </Tooltip>
            </Popover>
            <Tooltip title={`${text.inboxSearch} (⌘F)`}>
              <Button
                aria-label={text.inboxSearch}
                icon={<SearchOutlined />}
                onClick={() => openGlobalSearch({ scope: 'inbox' })}
                shape="round"
                size="small"
              />
            </Tooltip>
            <Tooltip title={text.inboxRefresh}>
              <Button
                aria-label={text.inboxRefresh}
                icon={<ReloadOutlined />}
                loading={inbox.isFetching}
                onClick={() => void inbox.refetch()}
                shape="round"
                size="small"
              />
            </Tooltip>
            <Tooltip title={text.inboxOpenFullInBrowser}>
              <Button
                aria-label={text.inboxOpenFullInBrowser}
                icon={<LinkOutlined />}
                onClick={() => openWebPath('/portal/inbox')}
                shape="round"
                size="small"
              />
            </Tooltip>
          </div>
        </div>
      </div>

      {degradedSources.length > 0 ? (
        <Alert
          className="inbox-degraded-alert"
          description={degradedSources
            .map((source) => `${categoryLabel(source.category, text)}: ${source.reason}`)
            .join('；')}
          showIcon
          title={text.inboxDegradedWarning}
          type="warning"
        />
      ) : null}

      {inbox.isLoading ? (
        <Skeleton active paragraph={{ rows: 6 }} />
      ) : inbox.isError ? (
        <Alert
          action={
            <Button onClick={() => void inbox.refetch()} size="small">
              {text.retry}
            </Button>
          }
          description={inbox.error instanceof ApiError ? inbox.error.message : text.offlineHelp}
          showIcon
          title={text.inboxLoadFailed}
          type="error"
        />
      ) : items.length === 0 ? (
        <Empty description={emptyDescription} />
      ) : !wide && narrowDetailOpen && effectiveSelected ? (
        renderDetailPanel(effectiveSelected)
      ) : (
        <div className={`inbox-split${wide ? ' is-wide' : ' is-narrow'}`}>
          <div aria-label={text.inbox} className="inbox-master-list" ref={listScrollRef} role="listbox">
            {items.map((item) => {
              const status = statusMeta(item.status, text)
              const priority = priorityMeta(item.priority, text)
              const isSelected = effectiveSelected?.id === item.id
              return (
                <div
                  aria-selected={isSelected}
                  className={`inbox-list-item${isSelected ? ' active' : ''}`}
                  key={item.id}
                  onClick={() => openItem(item)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openItem(item)
                    }
                  }}
                  role="option"
                  tabIndex={0}
                >
                  <div className="inbox-list-item-top">
                    <span className={`inbox-status-dot status-${item.status}`} />
                    <span className="inbox-list-category">{categoryLabel(item.category, text)}</span>
                    <span className="inbox-list-status-text">{status.label}</span>
                    {item.priority !== 'normal' ? (
                      <span className={`inbox-priority-pill priority-${item.priority}`}>
                        {priority.label}
                      </span>
                    ) : null}
                  </div>
                  <strong className="inbox-list-item-title">{item.title}</strong>
                  <div className="inbox-list-item-sub">
                    <span>{item.requesterName || item.requesterId || '-'}</span>
                    {item.resourceName ? <span>· {item.resourceName}</span> : null}
                  </div>
                </div>
              )
            })}
          </div>
          {wide && effectiveSelected ? (
            renderDetailPanel(effectiveSelected)
          ) : !wide && effectiveSelected ? (
            <div className="inbox-inline-selected-detail">
              {renderDetailPanel(effectiveSelected)}
            </div>
          ) : null}
        </div>
      )}
      </div>
    </Page>
  )
}
