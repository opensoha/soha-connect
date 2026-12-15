import { type ReactNode, useState, type RefObject } from 'react'
import {
  ArrowLeftOutlined,
  CheckOutlined,
  CopyOutlined,
  DownOutlined,
  FileTextOutlined,
  RobotOutlined,
  UnorderedListOutlined,
  UserOutlined,
} from '@ant-design/icons'
import {
  WorkbenchInspector as SharedWorkbenchInspector,
  type WorkbenchInspectorTabDef,
} from '@opensoha/chat-ui'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { Select } from '@base-ui/react/select'
import { Alert, Empty, Spin } from 'antd'
import {
  isActiveRun,
  isCancellationPending,
  isDurableRun,
  isReadOnlyRun,
  buildArtifactHostingSource,
  isPublishablePersonalArtifact,
} from '@/assistant-api'
import { TaskUsage } from '@/assistant-background'
import { AssistantMeshPanel } from '@/assistant-mesh-panel'
import { RunTaskProgress } from '@/assistant-native-task'
import { AssistantProfile } from '@/assistant-profile'
import { AssistantWorkspace as PersonalVMWorkspace } from '@/assistant-workspace'
import { TaskApprovals } from '@/assistant/approval-card'
import { ExecutionTimeline } from '@/assistant/execution-timeline'
import {
  environmentNames,
  statusNames,
  type InspectorTab,
  type useAssistantController,
} from '@/assistant/use-assistant-controller'
import { useAssistantText } from '@/i18n/assistant-i18n'

export function WorkbenchInspector({
  controller,
  ordinary,
  portalContainer,
}: {
  controller: ReturnType<typeof useAssistantController>
  ordinary: boolean
  portalContainer: RefObject<HTMLElement | null>
}) {
  const t = useAssistantText()
  const [copiedArtifact, setCopiedArtifact] = useState(false)

  const {
    inspectorTab,
    openInspectorTab,
    closeInspector,
    selectedArtifact,
    closeArtifactPreview,
    openArtifactPreview,
    tasks,
    roots,
    id,
    messages,
    openChat,
    cancel,
    meshEnabled,
    meshEntry,
    openMesh,
    owner,
    bootstrap,
    setMeshPending,
    artifacts,
    setPublishDraft,
    workspacePreview,
    assistant,
    pending,
    startAppearancePrompt,
    environment,
    personalVMPending,
    environmentTemplates,
    setEnvironmentTemplate,
    selectedEnvironmentTemplate,
    environmentChange,
    environmentDeletion,
    environmentExport,
    environmentExportAbort,
    environmentBusy,
    canDeleteData,
    deletionTarget,
    setDeletionTarget,
    deletionName,
    setDeletionName,
    deletionMatches,
    canExportData,
    mainSessionId,
  } = controller

  const isOpen = Boolean(inspectorTab)
  const canPublishApp = Boolean(
    bootstrap?.permissionSnapshot.permissionKeys.includes('apphosting.apps.publish'),
  )

  // Keep Mesh inbox polling live for header badge when Mesh is enabled
  const meshPanelNode =
    meshEnabled && owner && bootstrap?.currentUser.userId ? (
      <AssistantMeshPanel
        embedded
        initial={meshEntry}
        onClose={closeInspector}
        onPendingCount={setMeshPending}
        onRunStarted={() => {
          void tasks.refetch()
          void messages.refetch()
        }}
        open={isOpen && inspectorTab === 'mesh'}
        owner={owner}
        projects={bootstrap.currentUser.projects ?? []}
        sessionId={meshEntry?.sessionId || id || undefined}
        teams={bootstrap.currentUser.teams ?? []}
        userId={bootstrap.currentUser.userId}
      />
    ) : null

  if (!isOpen) {
    return meshPanelNode
  }

  const availableTabs: { key: InspectorTab; label: string; icon: ReactNode }[] = [
    { key: 'tasks', label: t.inspectorTasks, icon: <UnorderedListOutlined /> },
    ...(!ordinary
      ? [
          { key: 'results' as const, label: t.inspectorResults, icon: <FileTextOutlined /> },
          ...(meshEnabled
            ? [{ key: 'mesh' as const, label: t.inspectorMesh, icon: <RobotOutlined /> }]
            : []),
          { key: 'me' as const, label: t.inspectorMe, icon: <UserOutlined /> },
        ]
      : []),
  ]

  const artifactContent =
    selectedArtifact && typeof selectedArtifact.dataSourceSnapshot?.content === 'string'
      ? selectedArtifact.dataSourceSnapshot.content
      : selectedArtifact
        ? JSON.stringify(
            {
              evidence: selectedArtifact.evidence,
              hypotheses: selectedArtifact.hypotheses,
              recommendations: selectedArtifact.recommendations,
            },
            null,
            2,
          )
        : ''

  const copyArtifactContent = async () => {
    if (!artifactContent) return
    try {
      await navigator.clipboard.writeText(artifactContent)
      setCopiedArtifact(true)
      window.setTimeout(() => setCopiedArtifact(false), 1500)
    } catch {
      setCopiedArtifact(false)
    }
  }

  const tasksBody = (
    <div className="app-assistant-inspector-pane">
      <div className="app-assistant-pane-head">
        <h3>{t.tasksHeading}</h3>
        <p>{t.tasksSubtitle}</p>
      </div>
      {!id && ordinary ? (
        <Empty description={t.tasksEmpty} />
      ) : tasks.isError ? (
        <button
          className="app-assistant-btn is-secondary"
          onClick={() => void tasks.refetch()}
          type="button"
        >
          {t.tasksLoadError}
        </button>
      ) : tasks.isPending ? (
        <Spin />
      ) : !roots.length ? (
        <Empty description={t.tasksEmpty} />
      ) : (
        roots.map((run) => (
          <article className="app-assistant-task" key={run.id}>
            <div className="app-assistant-task-head">
              <strong className="app-assistant-task-title">
                {typeof run.input?.question === 'string'
                  ? run.input.question
                  : `${run.providerKind} 任务`}
              </strong>
              <span className="app-assistant-pill">
                {isCancellationPending(run) ? t.canceling : statusNames[run.status] || run.status}
              </span>
            </div>
            <TaskUsage value={run.output?.usage} />
            <ExecutionTimeline
              hookOutcomes={run.output?.runtimeHooks}
              toolExecutions={run.toolExecutions}
              value={run.runtimeAssembly}
            />
            {isDurableRun(run) ? <RunTaskProgress key={`${owner}:${run.id}`} run={run} /> : null}
            {run.errorMessage ? <Alert title={run.errorMessage} type="error" /> : null}
            <div className="app-assistant-task-actions">
              {run.sessionId ? (
                <button
                  className="app-assistant-btn is-secondary"
                  onClick={() => openChat(run.sessionId!)}
                  type="button"
                >
                  {t.openChat}
                </button>
              ) : null}
              {meshEnabled && run.sessionId && run.status === 'completed' ? (
                <button
                  className="app-assistant-btn is-secondary"
                  onClick={() =>
                    openMesh('assets', { sessionId: run.sessionId, source: { runId: run.id } })
                  }
                  type="button"
                >
                  {t.refineRunResult}
                </button>
              ) : null}
              {run.sessionId && !isReadOnlyRun(run) && isActiveRun(run) ? (
                <button
                  className="app-assistant-btn is-secondary"
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate({ session: run.sessionId!, runId: run.id })}
                  type="button"
                >
                  {isCancellationPending(run) ? t.retryStop : t.cancelTask}
                </button>
              ) : null}
            </div>
            <TaskApprovals
              messages={run.sessionId === id ? (messages.data ?? []) : []}
              run={run}
            />
          </article>
        ))
      )}
    </div>
  )

  const resultsBody = (
    <div className="app-assistant-inspector-pane">
      {selectedArtifact ? (
        <div className="app-assistant-artifact-detail">
          <div className="app-assistant-artifact-toolbar">
            <button
              className="app-assistant-ghost-btn"
              onClick={closeArtifactPreview}
              type="button"
            >
              <ArrowLeftOutlined />
              <span>{t.backToResults}</span>
            </button>
            <button
              className="app-assistant-btn is-secondary"
              onClick={() => void copyArtifactContent()}
              type="button"
            >
              {copiedArtifact ? <CheckOutlined /> : <CopyOutlined />}
              <span>{copiedArtifact ? t.copied : t.copyMessage}</span>
            </button>
          </div>
          <h3 className="app-assistant-artifact-title">
            {selectedArtifact.title || t.sectionResults}
          </h3>
          {selectedArtifact.summary ? (
            <p className="app-assistant-artifact-summary">{selectedArtifact.summary}</p>
          ) : null}
          <pre className="app-assistant-result">{artifactContent}</pre>
        </div>
      ) : (
        <>
          <div className="app-assistant-pane-head">
            <h3>{t.resultsHeading}</h3>
          </div>
          {artifacts.isError ? (
            <button
              className="app-assistant-btn is-secondary"
              onClick={() => void artifacts.refetch()}
              type="button"
            >
              {t.resultsLoadError}
            </button>
          ) : artifacts.isPending ? (
            <Spin />
          ) : !artifacts.data?.length ? (
            <Empty description={t.resultsEmpty} />
          ) : (
            artifacts.data.map((entry) => (
              <article className="app-assistant-task" key={entry.id}>
                <strong className="app-assistant-task-title">
                  {entry.artifact.title || entry.artifact.kind}
                </strong>
                {entry.artifact.summary ? (
                  <p className="app-assistant-task-summary">{entry.artifact.summary}</p>
                ) : null}
                <div className="app-assistant-task-actions">
                  <button
                    className="app-assistant-btn is-secondary"
                    onClick={() => openArtifactPreview(entry.artifact)}
                    type="button"
                  >
                    {t.viewResult}
                  </button>
                  {entry.sessionId ? (
                    <button
                      className="app-assistant-btn is-secondary"
                      onClick={() => openChat(entry.sessionId!)}
                      type="button"
                    >
                      {t.openChat}
                    </button>
                  ) : null}
                  {canPublishApp && isPublishablePersonalArtifact(entry) ? (
                    <button
                      className="app-assistant-btn is-primary"
                      onClick={() =>
                        setPublishDraft({
                          defaultName: entry.artifact.title || entry.artifact.kind,
                          defaultDescription: entry.artifact.summary,
                          source: buildArtifactHostingSource(entry),
                        })
                      }
                      type="button"
                    >
                      {t.publishHostedApp}
                    </button>
                  ) : null}
                </div>
              </article>
            ))
          )}
        </>
      )}
    </div>
  )

  const meshBody = (
    <div className="app-assistant-inspector-pane">
      <div className="app-assistant-mesh-toolbar">
        <button
          className="app-assistant-btn is-secondary"
          disabled={workspacePreview.isPending}
          onClick={() => workspacePreview.mutate()}
          type="button"
        >
          {t.previewWorkspace}
        </button>
      </div>
      {meshPanelNode}
    </div>
  )

  const templateOptions = (environmentTemplates.data ?? []).map((item) => ({
    value: item.id,
    label: `${item.name}（${item.backend === 'vm' ? `VM · ${item.provider?.toUpperCase() || '提供方未确认'}` : 'Docker'}）`,
  }))

  const meBody = (
    <div className="app-assistant-inspector-pane">
      {assistant.data ? (
        <AssistantProfile
          assistant={assistant.data}
          busy={Object.values(pending).some(Boolean)}
          onPrompt={startAppearancePrompt}
        />
      ) : null}

      <p className="app-assistant-me-intro">主聊天与旁聊共享助手身份，各自保留消息和背景。</p>

      <Alert
        description={
          environment.isPending
            ? '正在读取个人环境的最近回执。'
            : environment.isError
              ? '无法确认环境状态，请重新读取。'
              : environment.data?.state === 'unprovisioned'
                ? '个人工作空间尚未开通。后台任务由已配置的运行器执行。'
                : environment.data?.state === 'deleted'
                  ? '持久数据已删除，已保留防重建记录。'
                  : ['deleting', 'deletion_unknown'].includes(environment.data?.state || '')
                    ? '持久数据删除尚未确认，请先核对环境。不会自动重试删除。'
                    : environment.data?.state === 'unknown'
                      ? '上次操作结果未确认，需核对原租约后再恢复。'
                      : personalVMPending
                        ? 'VM 已绑定，等待初始化与就绪验证。就绪前个人环境操作不可用，聊天仍可继续。'
                        : '环境状态来自服务端最近的实际回执。休眠保留持久数据。'
        }
        title={`个人工作空间：${
          environment.isError
            ? '读取失败'
            : environment.isPending
              ? '正在读取…'
              : environment.data
                ? personalVMPending
                  ? 'VM 待就绪'
                  : environmentNames[environment.data.state] || '状态未确认'
                : '尚未读取'
        }`}
        type="info"
      />

      {owner &&
      !environment.isError &&
      environment.data?.backend === 'vm' &&
      environment.data.dataInitialized &&
      environment.data.assistantId === assistant.data?.id ? (
        <PersonalVMWorkspace
          environment={environment.data}
          key={`${owner}:${environment.data.assistantId}`}
          onRefresh={() => void environment.refetch()}
          owner={owner}
        />
      ) : null}

      {environment.data?.dataInitialized && environment.data.state !== 'deleted' ? (
        <p className="app-assistant-me-note">
          持久文件保留至你显式删除。休眠、到期和取消不会删除文件；休眠后可导出 TAR 归档，最大 256
          MiB。
        </p>
      ) : null}

      {environmentExport.isPending ? (
        <button
          className="app-assistant-btn is-secondary"
          onClick={() => environmentExportAbort.current?.abort()}
          type="button"
        >
          取消导出
        </button>
      ) : null}

      {!environment.isError && environment.data?.observedAt ? (
        <p className="app-assistant-me-note tabular-nums">
          环境观察时间：{new Date(environment.data.observedAt).toLocaleString()}
        </p>
      ) : null}

      <button
        className="app-assistant-btn is-secondary app-assistant-environment-refresh"
        disabled={environment.isFetching}
        onClick={() => void environment.refetch()}
        type="button"
      >
        刷新环境状态
      </button>

      {!environment.isError && !environment.isPending && environment.data ? (
        <div className="app-assistant-environment-controls">
          {environment.data.state === 'unprovisioned' ? (
            <>
              <Select.Root
                disabled={environmentBusy || environmentTemplates.isError}
                items={templateOptions}
                modal={false}
                onValueChange={(val) => {
                  if (typeof val === 'string') setEnvironmentTemplate(val)
                }}
                value={selectedEnvironmentTemplate?.id ?? null}
              >
                <Select.Trigger
                  aria-label="个人环境模板"
                  className="app-assistant-select-trigger is-full"
                  type="button"
                >
                  <Select.Value placeholder="选择个人环境模板">
                    {() => selectedEnvironmentTemplate?.name || '选择个人环境模板'}
                  </Select.Value>
                  <Select.Icon className="app-assistant-select-caret">
                    <DownOutlined />
                  </Select.Icon>
                </Select.Trigger>
                <Select.Portal container={portalContainer}>
                  <Select.Positioner align="start" sideOffset={6}>
                    <Select.Popup className="app-assistant-select-popup soha-glass-chrome">
                      <Select.List className="app-assistant-select-list">
                        {templateOptions.map((opt) => (
                          <Select.Item
                            className="app-assistant-select-item"
                            key={opt.value}
                            value={opt.value}
                          >
                            <Select.ItemIndicator className="app-assistant-select-check">
                              <CheckOutlined />
                            </Select.ItemIndicator>
                            <Select.ItemText>{opt.label}</Select.ItemText>
                          </Select.Item>
                        ))}
                      </Select.List>
                    </Select.Popup>
                  </Select.Positioner>
                </Select.Portal>
              </Select.Root>

              <p className="app-assistant-me-note">
                {environmentTemplates.isError
                  ? '模板读取失败，请重新读取。'
                  : environmentTemplates.isFetching
                    ? '正在读取可用模板…'
                    : !environmentTemplates.data?.length
                      ? '暂无获准的个人环境模板，请联系管理员配置。'
                      : '模板是配置，开通后仍需节点回执确认。'}
              </p>

              {selectedEnvironmentTemplate ? (
                <p className="app-assistant-me-note tabular-nums">
                  {selectedEnvironmentTemplate.mode === 'observe-only'
                    ? '持久数据只读'
                    : '持久数据可写'}{' '}
                  · 磁盘 {Math.round(selectedEnvironmentTemplate.quota.diskBytes / 1048576)} MiB ·
                  内存 {Math.round(selectedEnvironmentTemplate.quota.memoryBytes / 1048576)} MiB ·
                  租约 {selectedEnvironmentTemplate.leaseSeconds} 秒
                </p>
              ) : null}

              {environmentTemplates.isError ? (
                <button
                  className="app-assistant-btn is-secondary"
                  onClick={() => void environmentTemplates.refetch()}
                  type="button"
                >
                  重新读取模板
                </button>
              ) : null}

              <button
                className="app-assistant-btn is-primary"
                disabled={
                  environmentBusy ||
                  !selectedEnvironmentTemplate ||
                  environmentTemplates.isError ||
                  environmentTemplates.isFetching
                }
                onClick={() =>
                  environmentChange.mutate({
                    action: 'wake',
                    templateId: selectedEnvironmentTemplate!.id,
                  })
                }
                type="button"
              >
                开通个人环境
              </button>
            </>
          ) : !['pending', 'deleting', 'deleted'].includes(environment.data.state) ? (
            <div className="app-assistant-env-actions">
              {environment.data.state === 'sleeping' && environment.data.dataInitialized ? (
                <button
                  aria-label="导出持久文件"
                  className="app-assistant-btn is-secondary"
                  disabled={
                    !canExportData ||
                    environmentBusy ||
                    environment.isFetching ||
                    environment.isError ||
                    environment.data.assistantId !== assistant.data?.id
                  }
                  onClick={() =>
                    environmentExport.mutate({
                      assistantId: environment.data!.assistantId,
                      environmentVersion: environment.data!.version,
                    })
                  }
                  type="button"
                >
                  导出持久文件
                </button>
              ) : null}
              {environment.data.state === 'sleeping' &&
              environment.data.dataInitialized &&
              !canExportData ? (
                <p className="app-assistant-me-note">
                  当前设备暂不支持文件导出，请使用桌面端或 Web。
                </p>
              ) : null}
              {['ready', 'quota_exceeded'].includes(environment.data.state) ? (
                <button
                  className="app-assistant-btn is-secondary"
                  disabled={environmentBusy}
                  onClick={() => environmentChange.mutate({ action: 'sleep' })}
                  type="button"
                >
                  休眠环境
                </button>
              ) : null}
              {['sleeping', 'expired', 'missing'].includes(environment.data.state) ? (
                <button
                  className="app-assistant-btn is-secondary"
                  disabled={environmentBusy}
                  onClick={() => environmentChange.mutate({ action: 'wake' })}
                  type="button"
                >
                  {environment.data.state === 'missing' ? '恢复环境' : '唤醒环境'}
                </button>
              ) : null}
              <button
                className="app-assistant-btn is-secondary"
                disabled={environmentBusy}
                onClick={() => environmentChange.mutate({ action: 'reconcile' })}
                type="button"
              >
                核对环境
              </button>
              {['sleeping', 'deletion_unknown'].includes(environment.data.state) ? (
                <button
                  className="app-assistant-btn is-danger"
                  disabled={!canDeleteData}
                  onClick={() => {
                    if (!canDeleteData || !assistant.data || !environment.data) return
                    setDeletionName('')
                    setDeletionTarget({
                      id: assistant.data.id,
                      name: assistant.data.name,
                      version: environment.data.version,
                    })
                  }}
                  type="button"
                >
                  删除持久数据
                </button>
              ) : null}
            </div>
          ) : null}

          {environment.data.state === 'missing' ? (
            <p className="app-assistant-me-note">恢复需要已有持久卷，不会重新创建空数据。</p>
          ) : null}
        </div>
      ) : null}

      <AlertDialog.Root
        onOpenChange={(open) => {
          if (!open) {
            if (environmentDeletion.isPending) return
            setDeletionTarget(undefined)
            setDeletionName('')
          }
        }}
        open={Boolean(deletionTarget)}
      >
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className="app-assistant-dialog-backdrop" />
          <AlertDialog.Popup className="app-assistant-dialog-popup soha-solid-surface">
            <AlertDialog.Title className="app-assistant-dialog-title">
              删除个人持久数据
            </AlertDialog.Title>
            <div className="app-assistant-dialog-body">
              <p>将永久删除「{deletionTarget?.name}」的持久文件。请先自行保留所需文件。</p>
              <p>
                输入助手完整名称「{deletionTarget?.name}」确认；取消不会发送删除请求。
              </p>
              <input
                aria-label="确认删除数据的助手全名"
                className="app-assistant-text-input"
                disabled={environmentBusy}
                maxLength={60}
                onChange={(event) => setDeletionName(event.target.value)}
                type="text"
                value={deletionName}
              />
              {deletionTarget && !canDeleteData ? (
                <p className="app-assistant-status-text" role="status">
                  环境或助手资料已变化，请取消并重新核对。
                </p>
              ) : null}
            </div>
            <div className="app-assistant-dialog-footer">
              <AlertDialog.Close
                className="app-assistant-btn is-secondary"
                disabled={environmentDeletion.isPending}
                type="button"
              >
                取消
              </AlertDialog.Close>
              <button
                aria-label="确认删除数据"
                className="app-assistant-btn is-danger"
                disabled={!deletionMatches || environmentDeletion.isPending}
                onClick={async () => {
                  if (!deletionMatches || !deletionTarget) return
                  try {
                    await environmentDeletion.mutateAsync({
                      assistantId: deletionTarget.id,
                      environmentVersion: deletionTarget.version,
                      confirmationName: deletionName,
                    })
                    setDeletionTarget(undefined)
                    setDeletionName('')
                  } catch {
                    // Keep dialog open; refreshed receipt gates another explicit request.
                  }
                }}
                type="button"
              >
                确认删除数据
              </button>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>

      <details className="app-assistant-connection-details">
        <summary>连接详情</summary>
        <p>
          <code>助手：{assistant.data?.id}</code>
        </p>
        <p>
          <code>主聊天：{mainSessionId}</code>
        </p>
      </details>
    </div>
  )

  const tabContentByKey: Record<InspectorTab, ReactNode> = {
    tasks: tasksBody,
    results: resultsBody,
    mesh: meshBody,
    me: meBody,
  }

  const sharedTabs: WorkbenchInspectorTabDef[] = availableTabs.map((tab) => ({
    key: tab.key,
    label: tab.label,
    icon: tab.icon,
    content: tabContentByKey[tab.key],
  }))

  return (
    <>
      {!ordinary && meshEnabled && inspectorTab !== 'mesh' ? (
        <div hidden>{meshBody}</div>
      ) : null}
      <SharedWorkbenchInspector
        activeTab={inspectorTab ?? undefined}
        ariaLabel={t.inspectorTitle}
        onClose={closeInspector}
        onTabChange={(next) => openInspectorTab(next as InspectorTab)}
        open={isOpen}
        portalContainer={portalContainer}
        tabs={sharedTabs}
      />
    </>
  )
}
