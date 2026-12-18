import { useEffect, useMemo, useState } from 'react'
import {
  CloudDownloadOutlined,
  DesktopOutlined,
  DownloadOutlined,
  CheckOutlined,
  ArrowUpOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import {
  Alert,
  App,
  Button,
  Descriptions,
  Drawer,
  Modal,
  Progress,
  Segmented,
  Skeleton,
  Tag,
  Tooltip,
} from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { CatalogSearch, catalogMatcher } from '@/components/catalog-search'
import { SoftwareAppIcon } from '@/components/software-icon'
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

export function SoftwarePage() {
  const { message } = App.useApp()
  const text = useText()
  const [searchParams, setSearchParams] = useSearchParams()
  const host = useAppStore((state) => state.host)
  const session = useAppStore((state) => state.session)
  const [selected, setSelected] = useState<SoftwarePackage | null>(null)
  const [detailApp, setDetailApp] = useState<SoftwarePackage | null>(null)
  const client = useQueryClient()
  const taskKey = useMemo(
    () => ['software-active-task', host?.serverUrl, session?.user.userId],
    [host?.serverUrl, session?.user.userId],
  )
  const [taskId, setTaskId] = useState(() => client.getQueryData<string>(taskKey))
  const [view, setView] = useState<'all' | 'installed' | 'updates'>('all')
  const [category, setCategory] = useState('')
  const [search, setSearch] = useState('')

  const catalogQuery = useQuery({
    queryKey: ['software'],
    queryFn: () => listSoftware(session!.accessToken),
    enabled: Boolean(session),
    refetchOnWindowFocus: 'always',
  })
  const taskQuery = useQuery({
    queryKey: ['software', 'task', taskId],
    queryFn: () => getSoftwareTask(taskId!),
    enabled: Boolean(taskId),
    refetchInterval: (query) => {
      const state = query.state.data?.task.state
      return query.state.status === 'error' || state === 'completed' || state === 'failed'
        ? false
        : 250
    },
  })
  const installMutation = useMutation({
    mutationFn: (software: SoftwarePackage) => installSoftware(software.id, session!.accessToken),
    onSuccess: (result) => {
      setSelected(null)
      closeDetailDrawer()
      client.setQueryData(taskKey, result.task.id)
      setTaskId(result.task.id)
    },
    onError: (error) => message.error(readableError(error, text)),
  })
  const task = taskQuery.data?.task || installMutation.data?.task
  const demo = catalogQuery.data?.demo === true
  const finished = task?.state === 'completed' || task?.state === 'failed'
  useEffect(() => {
    if (!finished || client.getQueryData(taskKey) !== task?.id) return
    client.removeQueries({ queryKey: taskKey, exact: true })
    if (task?.state === 'completed')
      void client.invalidateQueries({ queryKey: ['software'], exact: true })
  }, [client, finished, task?.id, task?.state, taskKey])
  const taskActive = Boolean(taskId && !finished && !taskQuery.isError)
  const taskLabels: Record<SoftwareTaskState, string> = {
    queued: text.softwareQueued,
    downloading: text.softwareDownloading,
    verifying: text.softwareVerifying,
    opening: text.softwareOpening,
    completed: demo ? text.storeDemoComplete : text.softwareCompleted,
    failed: text.softwareFailed,
  }

  const allItems = useMemo(() => catalogQuery.data?.items ?? [], [catalogQuery.data?.items])
  const installed = allItems.filter((item) => item.installedVersion)
  const updates = installed.filter((item) => item.updateAvailable)
  const source = view === 'installed' ? installed : view === 'updates' ? updates : allItems
  const categories = Array.from(new Set(source.flatMap((item) => item.category?.trim() || [])))
  const activeCategory = categories.includes(category) ? category : ''
  const searching = Boolean(search.trim())
  const matches = catalogMatcher(search)
  const filteredItems = source.filter((item) =>
    (!activeCategory || item.category?.trim() === activeCategory) &&
    matches(item.name, item.publisher, item.description, item.category, item.version, item.installedVersion),
  )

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
  const spotlightItem =
    view === 'all' && !activeCategory && !searching && filteredItems.length >= 2 ? filteredItems[0] : null
  const gridItems = spotlightItem ? filteredItems.slice(1) : filteredItems

  const versionLabel = (item: SoftwarePackage) =>
    item.installedVersion && item.updateAvailable
      ? item.installedVersion + ' → ' + item.version
      : item.version

  const renderInstallButton = (software: SoftwarePackage, detail = false) => {
    const active =
      (installMutation.isPending && installMutation.variables?.id === software.id) ||
      (task?.softwareId === software.id && taskActive)
    const installed = Boolean(software.installedVersion) && software.updateAvailable === false
    const update = Boolean(software.installedVersion) && software.updateAvailable === true
    const label = update ? text.storeUpdate : installed ? text.storeInstalled : text.install
    const icon = update ? <ArrowUpOutlined /> : installed ? <CheckOutlined /> : <DownloadOutlined />
    return (
      <Button
        aria-label={label + ' ' + software.name}
        block={detail}
        className="store-install-btn"
        disabled={(installed && !update) || taskActive || installMutation.isPending}
        icon={active ? undefined : icon}
        loading={installMutation.isPending && installMutation.variables?.id === software.id}
        onClick={(event) => {
          event.stopPropagation()
          setSelected(software)
        }}
        shape="round"
        size={detail ? 'large' : 'small'}
        type={update || (detail && !installed) ? 'primary' : 'default'}
      >
        {active && task?.softwareId === software.id ? task.progress + '%' : label}
      </Button>
    )
  }

  return (
    <Page hideHeader title={text.software}>
      <section className="software-workbench">
        <div className="store-header-bar">
          <Segmented<typeof view>
            aria-label={text.software}
            value={view}
            onChange={(next) => {
              setView(next)
              setCategory('')
            }}
            options={[
              { label: text.storeBrowse, value: 'all' },
              { label: text.storeInstalled + ' ' + installed.length, value: 'installed' },
              { label: text.storeUpdates + ' ' + updates.length, value: 'updates' },
            ]}
          />
          <div className="store-header-meta">
            {demo && (
              <Tooltip title={text.storeDemoNote}>
                <Tag color="gold">{text.storeDemo}</Tag>
              </Tooltip>
            )}
            {deviceLabel ? (
              <Tag className="store-platform-tag" icon={<DesktopOutlined />}>
                {deviceLabel}
              </Tag>
            ) : null}
          </div>
          <div className="store-search-actions">
            <CatalogSearch scope="software" value={search} onChange={setSearch} />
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

        <div aria-label={text.category} className="software-categories" role="group">
          <Button
            aria-pressed={activeCategory === ''}
            className="store-cat-pill"
            onClick={() => setCategory('')}
            shape="round"
            size="small"
            type={activeCategory === '' ? 'primary' : 'default'}
          >
            {text.portalAll}
          </Button>
          {categories.map((cat) => (
            <Button
              aria-pressed={activeCategory === cat}
              className="store-cat-pill"
              key={cat}
              onClick={() => setCategory(cat)}
              shape="round"
              size="small"
              type={activeCategory === cat ? 'primary' : 'default'}
            >
              {cat}
            </Button>
          ))}
        </div>

        {taskQuery.isError && !task && (
          <Alert
            showIcon
            type="warning"
            title={readableError(taskQuery.error, text)}
            action={
              <Button size="small" onClick={() => void taskQuery.refetch()}>
                {text.retry}
              </Button>
            }
          />
        )}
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
              </div>
            </div>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="store-empty-showcase">
            <div className="store-empty-center">
              <span className="store-empty-emblem">
                <SearchOutlined />
              </span>
              <h2>
                {searching || activeCategory || view === 'all'
                  ? text.softwareNoMatches
                  : view === 'updates'
                    ? text.storeNoUpdates
                    : text.storeNoneInstalled}
              </h2>
              <div className="store-empty-actions">
                <Button
                  onClick={() => {
                    if (searching) setSearch('')
                    else {
                      setCategory('')
                      setView('all')
                    }
                  }}
                  shape="round"
                  type="primary"
                >
                  {searching ? text.searchClearFilter : text.portalAll}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="store-catalog-content">
            <span className="visually-hidden">{text.softwareCompatible}</span>
            {spotlightItem ? (
              <div
                className="store-spotlight"
                onClick={() => setDetailApp(spotlightItem)}
                onKeyDown={(event) => {
                  if (
                    event.target === event.currentTarget &&
                    (event.key === 'Enter' || event.key === ' ')
                  ) {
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
                      <span>· {versionLabel(spotlightItem)}</span>
                      <span className="tabular-nums">
                        · {formatPackageSize(spotlightItem.size)}
                      </span>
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
                    if (
                      event.target === event.currentTarget &&
                      (event.key === 'Enter' || event.key === ' ')
                    ) {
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
                    <span>· {versionLabel(software)}</span>
                    <span className="tabular-nums">· {formatPackageSize(software.size)}</span>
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

            <div className="store-drawer-cta">{renderInstallButton(detailApp, true)}</div>

            <div className="store-spec-strip">
              <div className="store-spec-cell">
                <small>{text.storeCatalogVersion}</small>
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

            {detailApp.installedVersion && (
              <span>
                {text.storeCurrent} · {detailApp.installedVersion}
              </span>
            )}
            {detailApp.description ? (
              <p className="store-drawer-desc">{detailApp.description}</p>
            ) : null}

            <Alert
              description={demo ? text.storeDemoNote : text.storeSecurityNote}
              icon={<SafetyCertificateOutlined />}
              showIcon
              title={demo ? text.storeDemo : text.storeSecurityBadge}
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
        okText={demo ? text.storeDemoConfirm : text.installAndOpen}
        onCancel={() => {
          if (!installMutation.isPending) setSelected(null)
        }}
        onOk={() => {
          if (selected) installMutation.mutate(selected)
        }}
        open={Boolean(selected)}
        title={selected?.updateAvailable ? text.storeUpdateTitle : text.installSoftware}
      >
        <Descriptions
          column={1}
          items={
            selected
              ? [
                  { key: 'name', label: text.software, children: selected.name },
                  { key: 'publisher', label: text.publisher, children: selected.publisher },
                  ...(selected.installedVersion
                    ? [
                        {
                          key: 'installed',
                          label: text.storeCurrent,
                          children: selected.installedVersion,
                        },
                      ]
                    : []),
                  { key: 'version', label: text.storeCatalogVersion, children: selected.version },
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
        <Alert
          description={demo ? text.storeDemoNote : text.installWarning}
          showIcon
          type="warning"
        />
      </Modal>
    </Page>
  )
}
