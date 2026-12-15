import { useEffect, useMemo, useState } from 'react'
import {
  CopyOutlined,
  DeleteOutlined,
  ExportOutlined,
  LinkOutlined,
  PoweroffOutlined,
  ReloadOutlined,
} from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Modal,
  Select,
  Skeleton,
  Space,
  Tabs,
  Tag,
  Typography,
} from 'antd'
import { useSearchParams } from 'react-router-dom'
import { ApiError, buildWebMyAppsURL } from '@/api'
import { usePortalExtraText, type PortalExtraText } from '@/i18n/portal-extra-i18n'
import { openBrowserURL } from '@/native/host'
import { useAppStore } from '@/store'
import type {
  HostedApp,
  HostedAppRevision,
  HostedAppStatus,
  HostedAppVisibilityMode,
} from '@/types'
import { myAppsApi, resolveSafeHostedUrl } from './my-apps-api'
import './portal-extra.css'

function statusMeta(status: HostedAppStatus, t: PortalExtraText): { label: string; color: string } {
  switch (status) {
    case 'online':
      return { label: t.myAppsStatusOnline, color: 'green' }
    case 'offline':
      return { label: t.myAppsStatusOffline, color: 'default' }
    case 'suspended_by_admin':
      return { label: t.myAppsStatusSuspended, color: 'error' }
    default:
      return { label: t.myAppsStatusDraft, color: 'gold' }
  }
}

function visibilityLabel(mode: HostedAppVisibilityMode, t: PortalExtraText): string {
  switch (mode) {
    case 'organization':
      return t.myAppsVisibilityModeOrganization
    case 'selected':
      return t.myAppsVisibilityModeSelected
    default:
      return t.myAppsVisibilityModePrivate
  }
}

function formatTimestamp(raw: string): string {
  const parsed = Date.parse(raw)
  return Number.isNaN(parsed) ? raw : new Date(parsed).toLocaleString()
}

export function MyHostedAppsSection({
  canView,
  canPublish,
}: {
  canView: boolean
  canPublish: boolean
}) {
  const t = usePortalExtraText()
  const { message } = App.useApp()
  const serverURL = useAppStore((state) => state.host?.serverUrl)
  const currentUserId = useAppStore(
    (state) => state.bootstrap?.currentUser.userId || state.session?.user.userId || '',
  )

  const [searchParams, setSearchParams] = useSearchParams()
  const search = (searchParams.get('tab') === 'my_apps' ? searchParams.get('q') : '') || ''
  const [statusFilter, setStatusFilter] = useState<'all' | HostedAppStatus>('all')
  const [activeAppId, setActiveAppId] = useState<string | null>(null)

  const appsQuery = useQuery({
    queryKey: ['app-hosting', 'mine', { query: search.trim(), status: statusFilter }],
    queryFn: () =>
      myAppsApi.listMyApps({
        query: search.trim() || undefined,
        status: statusFilter === 'all' ? undefined : statusFilter,
        limit: 100,
      }),
    enabled: canView,
    retry: false,
  })
  const summaryQuery = useQuery({
    queryKey: ['app-hosting', 'mine', { query: '', status: 'all' }],
    queryFn: () => myAppsApi.listMyApps({ limit: 100 }),
    enabled: canView,
    staleTime: 30_000,
    retry: false,
  })

  const apps = useMemo(() => appsQuery.data?.items ?? [], [appsQuery.data?.items])
  const statusCounts = useMemo(() => {
    const source = summaryQuery.data?.items ?? apps
    const counts = { all: source.length, online: 0, offline: 0, draft: 0, suspended_by_admin: 0 }
    for (const item of source) {
      counts[item.status] = (counts[item.status] || 0) + 1
    }
    return counts
  }, [apps, summaryQuery.data?.items])
  const activeInitial = useMemo(
    () => apps.find((item) => item.id === activeAppId),
    [activeAppId, apps],
  )

  const openConsoleInBrowser = () => {
    if (!serverURL) {
      message.error(t.myAppsActionFailed)
      return
    }
    try {
      const target = buildWebMyAppsURL(serverURL)
      void openBrowserURL(target).catch(() => message.error(t.myAppsActionFailed))
    } catch {
      message.error(t.myAppsActionFailed)
    }
  }

  const openAppUrl = (rawUrl: string) => {
    const safe = resolveSafeHostedUrl(rawUrl, serverURL)
    if (!safe) {
      message.error(t.myAppsActionFailed)
      return
    }
    void openBrowserURL(safe).catch(() => message.error(t.myAppsActionFailed))
  }

  const copyAppUrl = async (rawUrl: string) => {
    const safe = resolveSafeHostedUrl(rawUrl, serverURL)
    if (!safe || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      message.error(t.myAppsCopyFailed)
      return
    }
    try {
      await navigator.clipboard.writeText(safe)
      message.success(t.myAppsCopied)
    } catch {
      message.error(t.myAppsCopyFailed)
    }
  }

  if (!canView) {
    return (
      <Alert
        description={t.myAppsNoPermissionAction}
        showIcon
        title={t.myAppsNoPermission}
        type="warning"
      />
    )
  }

  return (
    <div className="my-apps-section">
      <div className="my-apps-toolbar">
        <div className="my-apps-summary-bar" role="group" aria-label={t.myAppsStatusFilterLabel}>
          {(
            [
              { key: 'all', label: t.myAppsStatusAll, count: statusCounts.all },
              { key: 'online', label: t.myAppsStatusOnline, count: statusCounts.online },
              { key: 'offline', label: t.myAppsStatusOffline, count: statusCounts.offline },
              { key: 'draft', label: t.myAppsStatusDraft, count: statusCounts.draft },
              ...(statusCounts.suspended_by_admin > 0
                ? [{ key: 'suspended_by_admin', label: t.myAppsStatusSuspended, count: statusCounts.suspended_by_admin }]
                : []),
            ] as Array<{ key: 'all' | HostedAppStatus; label: string; count: number }>
          ).map((pill) => (
            <button
              aria-pressed={statusFilter === pill.key}
              className={`my-apps-summary-pill status-${pill.key}${statusFilter === pill.key ? ' is-active' : ''}`}
              key={pill.key}
              onClick={() => setStatusFilter(pill.key)}
              type="button"
            >
              <span>{pill.label}</span>
              <strong className="tabular-nums">{pill.count}</strong>
            </button>
          ))}
        </div>

        <Space wrap>
          {search ? (
            <Tag
              closable
              onClose={() => {
                const next = new URLSearchParams(searchParams)
                next.delete('q')
                setSearchParams(next, { replace: true })
              }}
            >
              {search}
            </Tag>
          ) : null}
          <Button
            icon={<ReloadOutlined />}
            loading={appsQuery.isFetching}
            onClick={() => void appsQuery.refetch()}
            shape="round"
            size="small"
          >
            {t.myAppsRefresh}
          </Button>
          <Button
            icon={<ExportOutlined />}
            onClick={openConsoleInBrowser}
            shape="round"
            size="small"
          >
            {t.myAppsCreateInBrowser}
          </Button>
        </Space>
      </div>

      {appsQuery.isLoading ? <Skeleton active paragraph={{ rows: 4 }} /> : null}

      {appsQuery.isError ? (
        <Alert
          action={
            <Button onClick={() => void appsQuery.refetch()} size="small">
              {t.myAppsRefresh}
            </Button>
          }
          description={appsQuery.error instanceof ApiError ? appsQuery.error.message : t.myAppsActionFailed}
          showIcon
          title={t.myAppsLoadFailed}
          type="error"
        />
      ) : null}

      {!appsQuery.isLoading && !appsQuery.isError && apps.length === 0 ? (
        <Empty description={t.myAppsEmptyTitle} image={Empty.PRESENTED_IMAGE_SIMPLE}>
          <Typography.Paragraph type="secondary">{t.myAppsEmptyHint}</Typography.Paragraph>
          <Button icon={<ExportOutlined />} onClick={openConsoleInBrowser} type="primary">
            {t.myAppsCreateInBrowser}
          </Button>
        </Empty>
      ) : null}

      {apps.length > 0 ? (
        <div className="my-apps-grid">
          {apps.map((app) => {
            const status = statusMeta(app.status, t)
            const safeUrl = resolveSafeHostedUrl(app.url, serverURL)
            return (
              <article className="my-app-card" key={app.id}>
                <div className="my-app-card-head">
                  <div className="my-app-card-title-wrap">
                    <span aria-hidden="true" className={`my-app-status-dot status-${app.status}`} />
                    <span className="my-app-card-title">{app.name}</span>
                  </div>
                  <Space size={4}>
                    <Tag>{app.kind === 'dynamic' ? t.myAppsFieldKindDynamic : t.myAppsFieldKindStatic}</Tag>
                    <Tag color={status.color}>{status.label}</Tag>
                  </Space>
                </div>
                {app.description ? <p className="my-app-card-desc">{app.description}</p> : null}
                {safeUrl ? (
                  <div className="my-app-url-bar">
                    <span className="my-app-url-text" title={safeUrl}>{safeUrl}</span>
                    <div className="my-app-url-actions">
                      <Button
                        aria-label={`${t.myAppsCopyPinnedUrl} ${app.name}`}
                        icon={<CopyOutlined />}
                        onClick={() => void copyAppUrl(app.url)}
                        size="small"
                      >
                        {t.myAppsCopyPinnedUrl}
                      </Button>
                      <Button
                        aria-label={`${t.myAppsOpenApp} ${app.name}`}
                        icon={<LinkOutlined />}
                        onClick={() => openAppUrl(app.url)}
                        size="small"
                      >
                        {t.myAppsOpenApp}
                      </Button>
                    </div>
                  </div>
                ) : null}
                <div className="my-app-card-meta">
                  <Tag>{visibilityLabel(app.visibility.mode, t)}</Tag>
                  {typeof app.activeRevisionNumber === 'number' ? (
                    <Tag className="tabular-nums">v{app.activeRevisionNumber}</Tag>
                  ) : null}
                  <span>
                    {t.myAppsUpdatedAt}: {formatTimestamp(app.updatedAt)}
                  </span>
                </div>
                <div className="my-app-card-actions">
                  <span />
                  <Button onClick={() => setActiveAppId(app.id)} size="small" type="primary">
                    {t.myAppsViewDetail}
                  </Button>
                </div>
              </article>
            )
          })}
        </div>
      ) : null}

      <MyAppDetailDrawer
        appId={activeAppId}
        canPublish={canPublish}
        currentUserId={currentUserId}
        initialApp={activeInitial}
        onClose={() => setActiveAppId(null)}
        onCopyUrl={(url) => void copyAppUrl(url)}
        onOpenUrl={openAppUrl}
      />
    </div>
  )
}

function MyAppDetailDrawer({
  appId,
  initialApp,
  currentUserId,
  canPublish,
  onClose,
  onCopyUrl,
  onOpenUrl,
}: {
  appId: string | null
  initialApp?: HostedApp
  currentUserId: string
  canPublish: boolean
  onClose: () => void
  onCopyUrl: (url: string) => void
  onOpenUrl: (url: string) => void
}) {
  const t = usePortalExtraText()
  const { message } = App.useApp()
  const queryClient = useQueryClient()
  const serverURL = useAppStore((state) => state.host?.serverUrl)
  const open = Boolean(appId)

  const [activeTab, setActiveTab] = useState('overview')
  const [selectedRevision, setSelectedRevision] = useState<HostedAppRevision | null>(null)
  const [visibilityMode, setVisibilityMode] = useState<HostedAppVisibilityMode>('private')
  const [visibilityReason, setVisibilityReason] = useState('')
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [deleteConfirmName, setDeleteConfirmName] = useState('')

  const detailQuery = useQuery({
    queryKey: ['app-hosting', 'detail', appId],
    queryFn: () => myAppsApi.getApp(appId!),
    enabled: open,
    retry: false,
  })
  const revisionsQuery = useQuery({
    queryKey: ['app-hosting', 'revisions', appId],
    queryFn: () => myAppsApi.listRevisions(appId!, { limit: 20 }),
    enabled: open,
    retry: false,
  })
  const logsQuery = useQuery({
    queryKey: ['app-hosting', 'logs', appId, selectedRevision?.id],
    queryFn: () => myAppsApi.getRevisionLogs(appId!, selectedRevision!.id),
    enabled: Boolean(open && appId && selectedRevision?.id),
    retry: false,
  })

  const app = detailQuery.data ?? initialApp
  const isOwner = Boolean(app && currentUserId && app.ownerUserId === currentUserId)
  const canEdit = Boolean(app && isOwner && canPublish && app.status !== 'suspended_by_admin')
  const safeUrl = app ? resolveSafeHostedUrl(app.url, serverURL) : null

  useEffect(() => {
    if (!open) {
      setActiveTab('overview')
      setSelectedRevision(null)
      setDeleteModalOpen(false)
      setDeleteConfirmName('')
      setVisibilityReason('')
    }
  }, [open, appId])

  useEffect(() => {
    if (app) {
      setVisibilityMode(app.visibility.mode)
    }
  }, [app])

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['app-hosting', 'mine'] }),
      queryClient.invalidateQueries({ queryKey: ['app-hosting', 'detail', appId] }),
      queryClient.invalidateQueries({ queryKey: ['portal', 'colleague-apps'] }),
    ])
  }

  const visibilityMutation = useMutation({
    mutationFn: () =>
      myAppsApi.updateVisibility(app!.id, {
        visibility: {
          mode: visibilityMode,
          ...(visibilityMode === 'selected'
            ? {
                userIds: app!.visibility.userIds,
                teamIds: app!.visibility.teamIds,
              }
            : {}),
        },
        reason: visibilityReason.trim() || undefined,
      }),
    onSuccess: async () => {
      message.success(t.myAppsVisibilitySaved)
      setVisibilityReason('')
      await refreshAll()
    },
    onError: (err) => message.error(err instanceof ApiError ? err.message : t.myAppsActionFailed),
  })

  const toggleOnlineMutation = useMutation({
    mutationFn: (goOnline: boolean) =>
      goOnline ? myAppsApi.bringOnline(app!.id) : myAppsApi.takeOffline(app!.id),
    onSuccess: async (_, goOnline) => {
      message.success(goOnline ? t.myAppsOnlineDone : t.myAppsOfflineDone)
      await refreshAll()
    },
    onError: (err) => message.error(err instanceof ApiError ? err.message : t.myAppsActionFailed),
  })

  const deleteMutation = useMutation({
    mutationFn: () =>
      myAppsApi.deleteApp(app!.id, { confirmationName: deleteConfirmName.trim() }),
    onSuccess: async () => {
      message.success(t.myAppsDeleteDone)
      setDeleteModalOpen(false)
      onClose()
      await refreshAll()
    },
    onError: (err) => message.error(err instanceof ApiError ? err.message : t.myAppsActionFailed),
  })

  return (
    <>
      <Drawer
        onClose={onClose}
        open={open}
        placement="right"
        size={520}
        title={app ? `${t.myAppsDrawerTitle} · ${app.name}` : t.myAppsDrawerTitle}
      >
        {detailQuery.isLoading && !app ? <Skeleton active paragraph={{ rows: 6 }} /> : null}
        {app ? (
          <Tabs
            activeKey={activeTab}
            items={[
              {
                key: 'overview',
                label: t.myAppsTabOverview,
                children: (
                  <Space orientation="vertical" size={14} style={{ width: '100%' }}>
                    {app.status === 'suspended_by_admin' ? (
                      <Alert
                        description={app.suspendedReason}
                        showIcon
                        title={t.myAppsSuspendedHint}
                        type="error"
                      />
                    ) : null}
                    {safeUrl ? (
                      <div>
                        <Typography.Text style={{ fontSize: 12 }} type="secondary">
                          {t.myAppsFieldPinnedUrl}
                        </Typography.Text>
                        <div className="my-app-url-box" style={{ marginTop: 6 }}>
                          <span className="my-app-url-text" title={safeUrl}>
                            {safeUrl}
                          </span>
                          <Space size={4}>
                            <Button
                              icon={<CopyOutlined />}
                              onClick={() => onCopyUrl(app.url)}
                              size="small"
                              type="text"
                            >
                              {t.myAppsCopyPinnedUrl}
                            </Button>
                            <Button
                              icon={<LinkOutlined />}
                              onClick={() => onOpenUrl(app.url)}
                              size="small"
                              type="primary"
                            >
                              {t.myAppsOpenApp}
                            </Button>
                          </Space>
                        </div>
                      </div>
                    ) : null}
                    <Descriptions
                      column={1}
                      items={[
                        { key: 'name', label: t.myAppsFieldName, children: app.name },
                        {
                          key: 'status',
                          label: t.myAppsFieldStatus,
                          children: (
                            <Tag color={statusMeta(app.status, t).color}>
                              {statusMeta(app.status, t).label}
                            </Tag>
                          ),
                        },
                        {
                          key: 'kind',
                          label: t.myAppsFieldKind,
                          children:
                            app.kind === 'dynamic'
                              ? t.myAppsFieldKindDynamic
                              : t.myAppsFieldKindStatic,
                        },
                        {
                          key: 'revision',
                          label: t.myAppsFieldActiveRevision,
                          children:
                            typeof app.activeRevisionNumber === 'number'
                              ? `v${app.activeRevisionNumber}`
                              : '-',
                        },
                        {
                          key: 'updated',
                          label: t.myAppsFieldUpdatedAt,
                          children: formatTimestamp(app.updatedAt),
                        },
                      ]}
                      size="small"
                    />
                  </Space>
                ),
              },
              {
                key: 'revisions',
                label: t.myAppsTabRevisions,
                children: (
                  <Space orientation="vertical" size={12} style={{ width: '100%' }}>
                    {revisionsQuery.isLoading ? <Skeleton active paragraph={{ rows: 3 }} /> : null}
                    {revisionsQuery.isError ? (
                      <Alert showIcon title={t.myAppsRevisionsFailed} type="warning" />
                    ) : null}
                    {revisionsQuery.data?.items.length === 0 ? (
                      <Empty description={t.myAppsRevisionsEmpty} image={Empty.PRESENTED_IMAGE_SIMPLE} />
                    ) : null}
                    {revisionsQuery.data?.items.map((rev) => (
                      <div className="mfa-credential-item" key={rev.id}>
                        <div>
                          <Space size={6}>
                            <Typography.Text strong className="tabular-nums">
                              v{rev.revisionNumber}
                            </Typography.Text>
                            <Tag>{rev.status}</Tag>
                            {rev.id === app.activeRevisionId ? (
                              <Tag color="green">{t.myAppsRevisionActive}</Tag>
                            ) : null}
                          </Space>
                          <div style={{ fontSize: 12, color: 'var(--soha-text-secondary)', marginTop: 2 }}>
                            {formatTimestamp(rev.createdAt)}
                          </div>
                        </div>
                        <Button
                          onClick={() => setSelectedRevision(rev)}
                          size="small"
                          type={selectedRevision?.id === rev.id ? 'primary' : 'default'}
                        >
                          {t.myAppsLogsTitle}
                        </Button>
                      </div>
                    ))}
                    {selectedRevision ? (
                      <div>
                        <Typography.Text strong style={{ fontSize: 12 }}>
                          {t.myAppsLogsTitle} · v{selectedRevision.revisionNumber}
                        </Typography.Text>
                        {logsQuery.isLoading ? (
                          <Skeleton active paragraph={{ rows: 2 }} style={{ marginTop: 8 }} />
                        ) : logsQuery.isError ? (
                          <Alert
                            showIcon
                            style={{ marginTop: 8 }}
                            title={t.myAppsLogsFailed}
                            type="warning"
                          />
                        ) : (logsQuery.data?.items.length ?? 0) === 0 ? (
                          <Typography.Paragraph style={{ marginTop: 8 }} type="secondary">
                            {t.myAppsLogsEmpty}
                          </Typography.Paragraph>
                        ) : (
                          <div className="my-app-log-box" style={{ marginTop: 8 }}>
                            {logsQuery.data!.items.map((entry, idx) => (
                              <div className="my-app-log-line" key={`${entry.at}-${idx}`}>
                                <Tag>{entry.source === 'build' ? t.myAppsLogSourceBuild : t.myAppsLogSourceRuntime}</Tag>
                                <span className="my-app-log-time">{formatTimestamp(entry.at)}</span>
                                <span>{entry.message}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </Space>
                ),
              },
              {
                key: 'visibility',
                label: t.myAppsTabVisibility,
                children: (
                  <Space orientation="vertical" size={12} style={{ width: '100%' }}>
                    {app.pendingVisibilityApproval?.status === 'pending' ? (
                      <Alert showIcon title={t.myAppsVisibilityPending} type="info" />
                    ) : null}
                    {!canEdit ? (
                      <Alert showIcon title={t.myAppsVisibilityNoPermission} type="warning" />
                    ) : null}
                    <Select<HostedAppVisibilityMode>
                      aria-label={t.myAppsVisibilityTitle}
                      disabled={!canEdit}
                      onChange={setVisibilityMode}
                      options={[
                        { value: 'private', label: t.myAppsVisibilityModePrivate },
                        { value: 'selected', label: t.myAppsVisibilityModeSelected },
                        { value: 'organization', label: t.myAppsVisibilityModeOrganization },
                      ]}
                      style={{ width: '100%' }}
                      value={visibilityMode}
                    />
                    {visibilityMode === 'selected' ? (
                      <Typography.Text style={{ fontSize: 12 }} type="secondary">
                        {t.myAppsVisibilitySelectedHint}
                      </Typography.Text>
                    ) : null}
                    <Input.TextArea
                      aria-label={t.myAppsVisibilityReasonLabel}
                      disabled={!canEdit}
                      onChange={(event) => setVisibilityReason(event.target.value)}
                      placeholder={t.myAppsVisibilityReasonPlaceholder}
                      rows={2}
                      value={visibilityReason}
                    />
                    <Button
                      disabled={!canEdit}
                      loading={visibilityMutation.isPending}
                      onClick={() => visibilityMutation.mutate()}
                      type="primary"
                    >
                      {t.myAppsVisibilitySave}
                    </Button>
                  </Space>
                ),
              },
              {
                key: 'lifecycle',
                label: t.myAppsTabLifecycle,
                children: (
                  <Space orientation="vertical" size={14} style={{ width: '100%' }}>
                    {!canEdit ? (
                      <Alert showIcon title={t.myAppsLifecycleNoPermission} type="warning" />
                    ) : null}
                    {app.status === 'online' ? (
                      <div className="mfa-credential-item">
                        <div>
                          <Typography.Text strong>{t.myAppsTakeOffline}</Typography.Text>
                          <div style={{ fontSize: 12, color: 'var(--soha-text-secondary)' }}>
                            {t.myAppsTakeOfflineHint}
                          </div>
                        </div>
                        <Button
                          disabled={!canEdit}
                          icon={<PoweroffOutlined />}
                          loading={toggleOnlineMutation.isPending}
                          onClick={() => toggleOnlineMutation.mutate(false)}
                        >
                          {t.myAppsTakeOffline}
                        </Button>
                      </div>
                    ) : (
                      <div className="mfa-credential-item">
                        <div>
                          <Typography.Text strong>{t.myAppsBringOnline}</Typography.Text>
                          <div style={{ fontSize: 12, color: 'var(--soha-text-secondary)' }}>
                            {t.myAppsBringOnlineHint}
                          </div>
                        </div>
                        <Button
                          disabled={!canEdit}
                          icon={<PoweroffOutlined />}
                          loading={toggleOnlineMutation.isPending}
                          onClick={() => toggleOnlineMutation.mutate(true)}
                          type="primary"
                        >
                          {t.myAppsBringOnline}
                        </Button>
                      </div>
                    )}

                    <div className="mfa-credential-item">
                      <div>
                        <Typography.Text strong type="danger">
                          {t.myAppsDelete}
                        </Typography.Text>
                        <div style={{ fontSize: 12, color: 'var(--soha-text-secondary)' }}>
                          {t.myAppsDeleteHint}
                        </div>
                      </div>
                      <Button
                        danger
                        disabled={!canEdit}
                        icon={<DeleteOutlined />}
                        onClick={() => {
                          setDeleteConfirmName('')
                          setDeleteModalOpen(true)
                        }}
                      >
                        {t.myAppsDelete}
                      </Button>
                    </div>
                  </Space>
                ),
              },
            ]}
            onChange={setActiveTab}
          />
        ) : null}
      </Drawer>

      <Modal
        cancelText={t.myAppsDeleteCancel}
        confirmLoading={deleteMutation.isPending}
        okButtonProps={{
          danger: true,
          disabled: !app || deleteConfirmName.trim() !== app.name,
        }}
        okText={t.myAppsDeleteConfirmAction}
        onCancel={() => {
          setDeleteModalOpen(false)
          setDeleteConfirmName('')
        }}
        onOk={() => deleteMutation.mutate()}
        open={deleteModalOpen}
        title={t.myAppsDeleteConfirmTitle}
      >
        <Space orientation="vertical" size={10} style={{ width: '100%' }}>
          <Typography.Text>
            {t.myAppsDeleteConfirmHint}: <strong>{app?.name}</strong>
          </Typography.Text>
          <Input
            aria-label={t.myAppsDeleteConfirmPlaceholder}
            onChange={(event) => setDeleteConfirmName(event.target.value)}
            placeholder={t.myAppsDeleteConfirmPlaceholder}
            value={deleteConfirmName}
          />
        </Space>
      </Modal>
    </>
  )
}
