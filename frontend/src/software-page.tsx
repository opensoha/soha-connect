import { useEffect, useMemo, useState } from 'react'
import {
  AppstoreOutlined,
  CloudDownloadOutlined,
  CodeOutlined,
  DesktopOutlined,
  DownloadOutlined,
  HighlightOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  ToolOutlined,
} from '@ant-design/icons'
import { Alert, App, Button, Descriptions, Drawer, Modal, Progress, Skeleton, Tag, Tooltip } from 'antd'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { openGlobalSearch } from '@/components/command-palette'
import { useText } from '@/i18n'
import { getSoftwareTask, installSoftware, listSoftware } from '@/native/host'
import { Page, readableError } from '@/pages'
import { useAppStore } from '@/store'
import type { SoftwarePackage, SoftwareTaskState } from '@/types'

function formatPackageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  let val = bytes
  let unit = 0
  while (val >= 1024 && unit < units.length - 1) {
    val /= 1024
    unit += 1
  }
  return `${val >= 10 || unit === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[unit]}`
}

function formatPlatformLabel(platform?: string, arch?: string): string {
  const os =
    platform === 'darwin'
      ? 'macOS'
      : platform === 'windows'
        ? 'Windows'
        : platform === 'linux'
          ? 'Linux'
          : platform || ''
  const cpu =
    platform === 'darwin' && arch === 'arm64'
      ? 'Apple Silicon'
      : platform === 'darwin' && arch === 'amd64'
        ? 'Intel'
        : arch === 'amd64'
          ? 'x64'
          : arch || ''
  return [os, cpu].filter(Boolean).join(' · ')
}

function SoftwareAppIcon({
  software,
  size = 48,
}: {
  software: Pick<SoftwarePackage, 'name' | 'category'>
  size?: number
}) {
  const source = `${software.category || ''} ${software.name}`.toLowerCase()
  const glyph =
    source.includes('开发') || source.includes('dev') || source.includes('code') || source.includes('ide')
      ? <CodeOutlined />
      : source.includes('设计') || source.includes('design') || source.includes('figma')
        ? <HighlightOutlined />
        : source.includes('安全') || source.includes('security') || source.includes('vpn')
          ? <SafetyCertificateOutlined />
          : source.includes('工具') || source.includes('tool') || source.includes('agent')
            ? <ToolOutlined />
            : <AppstoreOutlined />

  const tone =
    source.includes('安全') || source.includes('security')
      ? 'tone-emerald'
      : source.includes('设计') || source.includes('design')
        ? 'tone-amber'
        : source.includes('开发') || source.includes('dev')
          ? 'tone-indigo'
          : 'tone-neutral'

  return (
    <span
      aria-hidden="true"
      className={`store-app-icon ${tone}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.44) }}
    >
      {glyph}
    </span>
  )
}

export function SoftwarePage() {
  const { message } = App.useApp()
  const text = useText()
  const [searchParams, setSearchParams] = useSearchParams()
  const host = useAppStore((state) => state.host)
  const session = useAppStore((state) => state.session)
  const [selected, setSelected] = useState<SoftwarePackage | null>(null)
  const [detailApp, setDetailApp] = useState<SoftwarePackage | null>(null)
  const [taskId, setTaskId] = useState<string | null>(null)
  const [category, setCategory] = useState('')

  const catalogQuery = useQuery({
    queryKey: ['software'],
    queryFn: () => listSoftware(session!.accessToken),
    enabled: Boolean(session),
  })
  const taskQuery = useQuery({
    queryKey: ['software', 'task', taskId],
    queryFn: () => getSoftwareTask(taskId!),
    enabled: Boolean(taskId),
    refetchInterval: (query) => {
      const state = query.state.data?.task.state
      return query.state.status === 'error' ||
        state === 'completed' ||
        state === 'failed'
        ? false
        : 250
    },
  })
  const installMutation = useMutation({
    mutationFn: (software: SoftwarePackage) =>
      installSoftware(software.id, session!.accessToken),
    onSuccess: (result) => {
      setSelected(null)
      setTaskId(result.task.id)
    },
    onError: (error) => message.error(readableError(error, text)),
  })
  const task = taskQuery.data?.task || installMutation.data?.task
  const taskActive = Boolean(
    task && task.state !== 'completed' && task.state !== 'failed',
  )
  const taskLabels: Record<SoftwareTaskState, string> = {
    queued: text.softwareQueued,
    downloading: text.softwareDownloading,
    verifying: text.softwareVerifying,
    opening: text.softwareOpening,
    completed: text.softwareCompleted,
    failed: text.softwareFailed,
  }

  const allItems = useMemo(() => catalogQuery.data?.items ?? [], [catalogQuery.data?.items])
  const categories = useMemo(
    () =>
      Array.from(
        new Set(allItems.map((item) => item.category?.trim()).filter(Boolean) as string[]),
      ),
    [allItems],
  )
  const filteredItems = useMemo(() => {
    if (!category) return allItems
    return allItems.filter((item) => item.category === category)
  }, [allItems, category])

  const highlightId = searchParams.get('highlight')
  useEffect(() => {
    if (!highlightId || !allItems.length) return
    const matched = allItems.find((item) => item.id === highlightId)
    if (matched) setDetailApp(matched)
  }, [allItems, highlightId])

  const closeDetailDrawer = () => {
    setDetailApp(null)
    if (highlightId) {
      const next = new URLSearchParams(searchParams)
      next.delete('highlight')
      setSearchParams(next, { replace: true })
    }
  }

  const deviceLabel = formatPlatformLabel(host?.app.platform, host?.app.arch)
  const spotlightItem = !category && filteredItems.length >= 2 ? filteredItems[0] : null
  const gridItems = spotlightItem ? filteredItems.slice(1) : filteredItems

  const renderInstallButton = (software: SoftwarePackage) => {
    const isTaskForItem = task?.softwareId === software.id
    const isInstallingThis =
      (installMutation.isPending && installMutation.variables?.id === software.id) ||
      (isTaskForItem && taskActive)
    const isDoneThis = isTaskForItem && task?.state === 'completed'

    return (
      <Button
        aria-label={`${text.install} ${software.name}`}
        className="store-install-btn"
        disabled={taskActive || installMutation.isPending}
        icon={!isInstallingThis ? <DownloadOutlined /> : undefined}
        loading={installMutation.isPending && installMutation.variables?.id === software.id}
        onClick={(event) => {
          event.stopPropagation()
          setSelected(software)
        }}
        shape="round"
        size="small"
        type={isDoneThis ? 'default' : 'primary'}
      >
        {isInstallingThis && task
          ? `${task.progress}%`
          : isDoneThis
            ? text.softwareCompleted
            : text.install}
      </Button>
    )
  }

  return (
    <Page hideHeader title={text.software}>
      <section className="software-workbench">
        <div className="store-header-bar">
          <div aria-label={text.category} className="software-categories" role="group">
            <Button
              aria-pressed={category === ''}
              className="store-cat-pill"
              onClick={() => setCategory('')}
              shape="round"
              size="small"
              type={category === '' ? 'primary' : 'default'}
            >
              {text.portalAll}
            </Button>
            {categories.map((cat) => (
              <Button
                aria-pressed={category === cat}
                className="store-cat-pill"
                key={cat}
                onClick={() => setCategory(cat)}
                shape="round"
                size="small"
                type={category === cat ? 'primary' : 'default'}
              >
                {cat}
              </Button>
            ))}
          </div>

          <div className="store-header-meta">
            {deviceLabel ? (
              <Tag className="store-platform-tag" icon={<DesktopOutlined />}>
                {deviceLabel}
              </Tag>
            ) : null}
            <Tooltip title={`${text.searchInModule} (${text.software})`}>
              <Button
                aria-label={text.softwareSearch}
                icon={<SearchOutlined />}
                onClick={() => openGlobalSearch({ scope: 'software' })}
                shape="round"
                size="small"
              />
            </Tooltip>
            <Tooltip title={text.softwareRefresh}>
              <Button
                aria-label={text.softwareRefresh}
                icon={<ReloadOutlined />}
                loading={catalogQuery.isFetching}
                onClick={() => void catalogQuery.refetch()}
                shape="round"
                size="small"
              />
            </Tooltip>
          </div>
        </div>

        {task ? (
          <section aria-live="polite" className="workspace-card store-task-banner">
            <div className="store-task-top">
              <div className="store-task-title">
                <CloudDownloadOutlined />
                <strong>{task.name}</strong>
                <Tag
                  color={
                    task.state === 'failed'
                      ? 'error'
                      : task.state === 'completed'
                        ? 'success'
                        : 'processing'
                  }
                >
                  {taskLabels[task.state]}
                </Tag>
              </div>
              <span className="store-task-desc">{task.message}</span>
            </div>
            <Progress
              aria-label={taskLabels[task.state]}
              percent={task.progress}
              size="small"
              status={
                task.state === 'failed'
                  ? 'exception'
                  : task.state === 'completed'
                    ? 'success'
                    : 'active'
              }
            />
            {taskQuery.isError ? (
              <Alert
                action={
                  <Button onClick={() => void taskQuery.refetch()} size="small">
                    {text.retry}
                  </Button>
                }
                description={readableError(taskQuery.error, text)}
                showIcon
                type="warning"
              />
            ) : null}
          </section>
        ) : null}

        {catalogQuery.isLoading ? (
          <div className="store-grid">
            {Array.from({ length: 6 }).map((_, index) => (
              <div className="store-app-card is-skeleton" key={index}>
                <Skeleton active avatar={{ shape: 'square', size: 48 }} paragraph={{ rows: 1 }} />
              </div>
            ))}
          </div>
        ) : catalogQuery.isError ? (
          <Alert
            action={
              <Button onClick={() => void catalogQuery.refetch()} size="small">
                {text.retry}
              </Button>
            }
            description={readableError(catalogQuery.error, text)}
            showIcon
            title={text.softwareLoadFailed}
            type="warning"
          />
        ) : !allItems.length ? (
          <div className="store-empty-showcase">
            <div aria-hidden="true" className="store-empty-ghost-shelf">
              <span className="store-ghost-tile" />
              <span className="store-ghost-tile" />
              <span className="store-ghost-tile" />
            </div>
            <div className="store-empty-center">
              <span className="store-empty-emblem">
                <CloudDownloadOutlined />
              </span>
              <h2>{text.noSoftware}</h2>
              <p>{text.storeEmptyHint}</p>
              <div className="store-empty-actions">
                <Button
                  icon={<ReloadOutlined />}
                  loading={catalogQuery.isFetching}
                  onClick={() => void catalogQuery.refetch()}
                  shape="round"
                  type="primary"
                >
                  {text.softwareRefresh}
                </Button>
                <Button
                  icon={<SearchOutlined />}
                  onClick={() => openGlobalSearch({ scope: 'apps' })}
                  shape="round"
                >
                  {text.storeBrowseGlobal}
                </Button>
              </div>
            </div>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="store-empty-showcase">
            <div className="store-empty-center">
              <span className="store-empty-emblem">
                <SearchOutlined />
              </span>
              <h2>{text.softwareNoMatches}</h2>
              <div className="store-empty-actions">
                <Button onClick={() => setCategory('')} shape="round" type="primary">
                  {text.portalAll}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="store-catalog-content">
            {spotlightItem ? (
              <div
                className="store-spotlight"
                onClick={() => setDetailApp(spotlightItem)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    setDetailApp(spotlightItem)
                  }
                }}
                role="button"
                tabIndex={0}
              >
                <div className="store-spotlight-main">
                  <SoftwareAppIcon size={58} software={spotlightItem} />
                  <div className="store-spotlight-copy">
                    <span className="store-spotlight-kicker">
                      {text.storeSpotlightBadge}
                      {spotlightItem.category ? ` · ${spotlightItem.category}` : ''}
                    </span>
                    <h2>{spotlightItem.name}</h2>
                    {spotlightItem.description ? <p>{spotlightItem.description}</p> : null}
                    <div className="store-app-meta">
                      <span>{spotlightItem.publisher}</span>
                      <span>· v{spotlightItem.version}</span>
                      <span className="tabular-nums">· {formatPackageSize(spotlightItem.size)}</span>
                      <span>· {text.softwareCompatible}</span>
                    </div>
                  </div>
                </div>
                <div className="store-spotlight-action">{renderInstallButton(spotlightItem)}</div>
              </div>
            ) : null}

            <div className="store-grid" role="list">
              {gridItems.map((software) => (
                <div
                  className="store-app-card"
                  key={software.id}
                  onClick={() => setDetailApp(software)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setDetailApp(software)
                    }
                  }}
                  role="listitem"
                  tabIndex={0}
                >
                  <div className="store-app-card-head">
                    <SoftwareAppIcon size={48} software={software} />
                    <div className="store-app-card-action">{renderInstallButton(software)}</div>
                  </div>
                  <div className="store-app-card-body">
                    <strong className="store-app-name">{software.name}</strong>
                    {software.description ? (
                      <p className="store-app-desc">{software.description}</p>
                    ) : null}
                  </div>
                  <div className="store-app-meta">
                    <span>{software.publisher}</span>
                    <span>· v{software.version}</span>
                    <span className="tabular-nums">· {formatPackageSize(software.size)}</span>
                    <span>· {text.softwareCompatible}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <Drawer
        onClose={closeDetailDrawer}
        open={Boolean(detailApp)}
        size={420}
        title={text.storeDetailsTitle}
      >
        {detailApp ? (
          <div className="store-drawer-body">
            <div className="store-drawer-hero">
              <SoftwareAppIcon size={64} software={detailApp} />
              <div className="store-drawer-hero-meta">
                <h2>{detailApp.name}</h2>
                <p>{detailApp.publisher}</p>
                <div className="store-drawer-hero-tags">
                  {detailApp.category ? <Tag>{detailApp.category}</Tag> : null}
                  <Tag color="green">{text.softwareCompatible}</Tag>
                </div>
              </div>
            </div>

            <div className="store-drawer-cta">
              <Button
                block
                disabled={taskActive || installMutation.isPending}
                icon={<DownloadOutlined />}
                loading={
                  installMutation.isPending && installMutation.variables?.id === detailApp.id
                }
                onClick={() => setSelected(detailApp)}
                shape="round"
                size="large"
                type="primary"
              >
                {text.install}
              </Button>
            </div>

            <div className="store-spec-strip">
              <div className="store-spec-cell">
                <small>{text.version}</small>
                <strong className="tabular-nums">{detailApp.version}</strong>
              </div>
              <div className="store-spec-cell">
                <small>{text.size}</small>
                <strong className="tabular-nums">{formatPackageSize(detailApp.size)}</strong>
              </div>
              <div className="store-spec-cell">
                <small>{text.storePlatformSpec}</small>
                <strong>{deviceLabel || text.softwareCompatible}</strong>
              </div>
            </div>

            {detailApp.description ? (
              <p className="store-drawer-desc">{detailApp.description}</p>
            ) : null}

            <Alert
              description={text.storeSecurityNote}
              icon={<SafetyCertificateOutlined />}
              showIcon
              title={text.storeSecurityBadge}
              type="info"
            />
          </div>
        ) : null}
      </Drawer>

      <Modal
        cancelButtonProps={{ disabled: installMutation.isPending }}
        cancelText={text.cancel}
        confirmLoading={installMutation.isPending}
        destroyOnHidden
        mask={{ closable: false }}
        okText={text.installAndOpen}
        onCancel={() => {
          if (!installMutation.isPending) setSelected(null)
        }}
        onOk={() => {
          if (selected) installMutation.mutate(selected)
        }}
        open={Boolean(selected)}
        title={text.installSoftware}
      >
        <Descriptions
          column={1}
          items={
            selected
              ? [
                  { key: 'name', label: text.software, children: selected.name },
                  { key: 'publisher', label: text.publisher, children: selected.publisher },
                  { key: 'version', label: text.version, children: selected.version },
                  {
                    key: 'size',
                    label: text.size,
                    children: `${formatPackageSize(selected.size)} (${selected.size.toLocaleString()} ${text.bytes})`,
                  },
                ]
              : []
          }
          size="small"
        />
        <Alert description={text.installWarning} showIcon type="warning" />
      </Modal>
    </Page>
  )
}
