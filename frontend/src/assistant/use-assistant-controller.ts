import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { App } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import type {
  PersonalEnvironment,
  WorkbenchAgentRun,
  WorkbenchAnalysisArtifact,
  WorkbenchImageAttachment,
  WorkbenchMessage,
  WorkbenchTaskIntent,
  WorkbenchTextAttachment,
} from '@opensoha/contracts/gen/ts/sohaapi'
import { ApiError } from '@/api'
import {
  assistantApi,
  isActiveRun,
  isCancellationPending,
  isReadOnlyRun,
  isTerminalRun,
  streamAssistant,
  type AssistantChatTask,
} from '@/assistant-api'
import type { WorkspaceAppPublishDraft } from '@/assistant-app-publish'
import { prepareAssistantAvatar, prepareChatImage } from '@/assistant-avatar-image'
import { hasMemoryDegradation, sessionBackground, type AssistantBackgroundSelection } from '@/assistant-background'
import { meshApi, type MeshAssistant } from '@/assistant-mesh-api'
import { useRequestRecovery } from '@/assistant-request-recovery'
import { useAssistantTopicsHost } from '@/assistant/assistant-topics-context'
import {
  deriveChatSessionTitle,
  MAX_TEXT_ATTACHMENTS,
  readFolderAttachments,
  readTextAttachments,
  resolveChatSurfacePolicy,
  resolveEffectiveRuntimeProfile,
  useSmartScroll,
} from '@opensoha/chat-ui'
import { useAssistantText } from '@/i18n/assistant-i18n'
import { openBrowserURL, previewMeshWorkspace } from '@/native/host'
import { selectAssistantOwner, useAppStore } from '@/store'

export type InspectorTab = 'tasks' | 'results' | 'mesh' | 'me'

export type MeshEntry = {
  key: number
  tab: 'find' | 'inbox' | 'assets' | 'profile' | 'sent'
  query?: string
  question?: string
  sessionId?: string
  workspaceSummary?: string
  source?: { messageIds?: string[]; runId?: string }
}

export const statusNames: Record<string, string> = {
  queued: '等待执行',
  running: '执行中',
  completed: '已完成',
  failed: '失败',
  canceled: '已取消',
  callback_timeout: '回调超时',
}

export const environmentNames: Record<PersonalEnvironment['state'], string> = {
  unprovisioned: '未开通',
  pending: '正在处理',
  ready: '就绪',
  sleeping: '休眠',
  missing: '环境缺失',
  expired: '租约已到期',
  unknown: '状态未确认',
  quota_exceeded: '配额已耗尽',
  deleting: '正在删除数据',
  deletion_unknown: '数据删除结果未确认',
  deleted: '持久数据已删除',
}

export function isRunSystemReply(item: WorkbenchMessage): boolean {
  return (
    item.role === 'system' &&
    typeof item.metadata?.agentRunId === 'string' &&
    Boolean(item.metadata.agentRunId)
  )
}

export function messageImages(item: WorkbenchMessage): WorkbenchImageAttachment[] {
  const images = item.metadata?.images
  return Array.isArray(images)
    ? images.filter((image): image is WorkbenchImageAttachment =>
        Boolean(
          image &&
            typeof image === 'object' &&
            'dataUrl' in image &&
            typeof image.dataUrl === 'string' &&
            image.dataUrl.length <= 700000 &&
            /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(image.dataUrl),
        ),
      )
    : []
}

export function messageReaction(messages: WorkbenchMessage[], target: WorkbenchMessage) {
  const reply = [...messages]
    .reverse()
    .find(
      (item) =>
        item.role === 'assistant' &&
        item.sessionId === target.sessionId &&
        item.metadata?.requestMessageId === target.id,
    )
  const emoji = reply?.metadata?.assistantReaction
  return typeof emoji === 'string' &&
    ['👋', '👍', '❤️', '😊', '🎉', '💡', '👀', '🤔', '✅', '🙏'].includes(emoji)
    ? emoji
    : undefined
}

async function readConversation<T>(read: () => Promise<T>) {
  try {
    return await read()
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
      return null
    }
    throw error
  }
}

export function useAssistantController({ ordinary }: { ordinary: boolean }) {
  const t = useAssistantText()
  const topicsHost = useAssistantTopicsHost()
  const { message, modal } = App.useApp()
  const client = useQueryClient()
  const bootstrap = useAppStore((state) => state.bootstrap)
  const serverUrl = useAppStore((state) => state.host?.serverUrl)
  const canExportData = useAppStore((state) =>
    ['darwin', 'linux', 'windows'].includes(state.host?.app.platform ?? ''),
  )
  const owner = useAppStore(selectAssistantOwner)
  const canChat = bootstrap?.permissionSnapshot.permissionKeys.includes('observe.ai.chat') ?? false
  const [params, setParams] = useSearchParams()

  const [inspectorTab, setInspectorTab] = useState<InspectorTab | null>(null)
  const [environmentTemplate, setEnvironmentTemplate] = useState<string>()
  const [deletionTarget, setDeletionTarget] = useState<{
    id: string
    name: string
    version: number
  }>()
  const [deletionName, setDeletionName] = useState('')
  const [deletionReconciled, setDeletionReconciled] = useState('')
  const [topicsOpen, setTopicsOpen] = useState(false)
  const [meshPending, setMeshPending] = useState(0)
  const [meshEntry, setMeshEntry] = useState<MeshEntry>()
  const [sideOpen, setSideOpen] = useState(false)
  const [professionalOpen, setProfessionalOpen] = useState(false)
  const [streamingRuntime, setStreamingRuntime] = useState<
    Record<string, { assembly?: unknown; hooks?: unknown } | undefined>
  >({})
  const [backgrounds, setBackgrounds] = useState<Record<string, AssistantBackgroundSelection>>({})
  const [memoryDraft, setMemoryDraft] = useState<{ fact: string; refs: string[] }>()
  const [title, setTitle] = useState('')
  const [appearanceDrafts, setAppearanceDrafts] = useState<
    Record<string, AssistantChatTask | undefined>
  >({})
  const [heldDrafts, setHeldDrafts] = useState<Record<string, string | undefined>>({})
  const [preparingImage, setPreparingImage] = useState(false)
  const [preparingFiles, setPreparingFiles] = useState(false)
  const [chatImages, setChatImages] = useState<
    Record<string, WorkbenchImageAttachment[] | undefined>
  >({})
  const [chatAttachments, setChatAttachments] = useState<
    Record<string, WorkbenchTextAttachment[] | undefined>
  >({})
  const [mentionTargets, setMentionTargets] = useState<
    Record<string, MeshAssistant | undefined>
  >({})
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const imagePickerRef = useRef<HTMLInputElement>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [live, setLive] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const [memoryWarnings, setMemoryWarnings] = useState<Record<string, boolean>>({})
  const [stopping, setStopping] = useState<Record<string, boolean>>({})
  const [profileChecks, setProfileChecks] = useState<
    Record<
      string,
      {
        requested: string
        status: 'checking' | 'unavailable' | 'saved' | 'observed'
      }
    >
  >({})
  const [selectedArtifact, setSelectedArtifact] = useState<WorkbenchAnalysisArtifact>()
  const [publishDraft, setPublishDraft] = useState<WorkspaceAppPublishDraft | null>(null)
  const streams = useRef<Record<string, AbortController>>({})
  const creatingDraftSession = useRef(false)
  const runIds = useRef<Record<string, string>>({})
  const runMessageStates = useRef(new Map<string, 'active' | 'refreshed'>())
  const requests = useRef<Record<string, { content: string; id: string; recoverable: boolean }>>({})

  const access = useQuery({
    queryKey: ['personal-agent-access', owner],
    queryFn: () => readConversation(assistantApi.access),
    enabled: !ordinary && canChat && Boolean(owner),
    retry: false,
    refetchInterval: 5000,
  })
  const canUseAgent = !ordinary && canChat && access.data?.status === 'approved'
  const meshProfile = useQuery({
    queryKey: ['assistant-mesh', owner, 'profile'],
    queryFn: meshApi.profile,
    enabled: canUseAgent && access.isSuccess && Boolean(owner),
    retry: false,
    refetchInterval: 10_000,
  })
  const meshEnabled = canUseAgent && access.isSuccess && meshProfile.isSuccess

  const policy = resolveChatSurfacePolicy(ordinary ? 'chat' : 'heya')
  const enabled = ordinary ? canChat : canUseAgent
  const main = useQuery({
    queryKey: ['ordinary-main', owner],
    queryFn: assistantApi.chatMain,
    enabled: false,
    retry: false,
  })
  const requestAccess = useMutation({
    mutationFn: assistantApi.requestAccess,
    onSuccess: () => client.invalidateQueries({ queryKey: ['personal-agent-access', owner] }),
    onError: (err: Error) => void message.error(err.message),
  })
  const assistant = useQuery({
    queryKey: ['personal-assistant', owner],
    queryFn: assistantApi.ensure,
    retry: false,
    enabled: canUseAgent && Boolean(owner),
  })
  const environment = useQuery({
    queryKey: ['assistant-environment', owner, assistant.data?.id],
    queryFn: () => assistantApi.environment(assistant.data!.id),
    enabled: canUseAgent && Boolean(owner && assistant.data?.id) && inspectorTab === 'me',
    retry: false,
    refetchInterval: 5000,
  })
  const personalVMPending =
    environment.data?.backend === 'vm' && environment.data.state === 'pending'
  const environmentTemplates = useQuery({
    queryKey: ['assistant-environment-templates', owner, assistant.data?.id],
    queryFn: assistantApi.environmentTemplates,
    enabled:
      canUseAgent &&
      Boolean(owner && assistant.data?.id) &&
      inspectorTab === 'me' &&
      !environment.isError &&
      environment.data?.state === 'unprovisioned',
    retry: false,
  })
  const selectedEnvironmentTemplate = environmentTemplates.data?.find(
    (item) => item.id === environmentTemplate,
  )
  const environmentChange = useMutation({
    mutationFn: (input: Parameters<typeof assistantApi.changeEnvironment>[1]) =>
      assistantApi.changeEnvironment(assistant.data!.id, input),
    retry: false,
    onSuccess: (result, input) => {
      if (input.action === 'reconcile' && result?.state === 'deletion_unknown') {
        setDeletionReconciled(`${result.assistantId}:${result.version}`)
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['assistant-environment'] }),
    onError: () => void message.error('环境操作未确认，请核对最新状态；不会自动重试。'),
  })
  const environmentDeletion = useMutation({
    mutationFn: assistantApi.deleteEnvironmentData,
    retry: false,
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['assistant-environment'] }),
        client.invalidateQueries({ queryKey: ['personal-assistant', owner] }),
      ])
    },
    onError: () => void message.error('数据删除结果未确认，请核对最新状态；不会自动重试。'),
  })
  const environmentExportAbort = useRef<AbortController | null>(null)
  useEffect(() => () => environmentExportAbort.current?.abort(), [owner, assistant.data?.id])
  const environmentExport = useMutation({
    mutationFn: (input: Parameters<typeof assistantApi.exportEnvironmentData>[0]) => {
      if (!canExportData) {
        throw new Error('当前设备暂不支持文件导出，请使用桌面端或 Web。')
      }
      const controller = new AbortController()
      environmentExportAbort.current = controller
      return assistantApi.exportEnvironmentData(input, controller.signal)
    },
    retry: false,
    onSuccess: (blob) => {
      if (!blob || environmentExportAbort.current?.signal.aborted) return
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'personal-data.tar'
      anchor.click()
      URL.revokeObjectURL(url)
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['assistant-environment'] }),
    onError: () => void message.error('数据导出未完成，请核对环境后再试；不会自动重试。'),
  })
  const environmentBusy =
    environmentChange.isPending ||
    environmentDeletion.isPending ||
    environmentExport.isPending

  const sessions = useQuery({
    queryKey: ['assistant-sessions', owner, ordinary],
    queryFn: ordinary ? assistantApi.chatSessions : assistantApi.sessions,
    enabled,
    refetchInterval: 5000,
  })
  const mainSessionId = policy.usesPersistentMainSession ? assistant.data?.mainSessionId : undefined
  const selectedId = params.get('session')
  const isNewChatDraft = policy.allowsNewChatDraft && !selectedId
  const id = selectedId || mainSessionId || ''
  const draftSessionKey = id || '__new_chat__'
  const listedSession = sessions.data?.find((item) => item.id === id)
  const detailKey = ['assistant-session', owner, ordinary, id]
  const profileCheck = profileChecks[id]
  const profileUnconfirmed =
    profileCheck?.status === 'checking' || profileCheck?.status === 'unavailable'
  const needsDetail =
    enabled &&
    Boolean(id) &&
    (Boolean(selectedId) ||
      Boolean(profileCheck) ||
      client.getQueryData(detailKey) === null ||
      (!listedSession && !sessions.isPending))
  const detail = useQuery({
    queryKey: detailKey,
    queryFn: () => readConversation(() => assistantApi.session(id, !ordinary)),
    enabled: needsDetail && !profileUnconfirmed,
    retry: false,
    staleTime: profileCheck ? 5000 : 0,
    refetchInterval: 5000,
  })
  const detailUnavailable = needsDetail && detail.data === null
  const current =
    needsDetail && (!profileUnconfirmed || detail.data !== undefined)
      ? (detail.data ?? undefined)
      : listedSession
  const canUseSession = enabled && (Boolean(current) || isNewChatDraft)
  const usesDsh =
    !current?.metadata?.agentProviderId ||
    ['dsh', 'internal', 'native'].includes(current.metadata.agentProviderId)
  const runtimeProfiles = useQuery({
    queryKey: ['assistant-runtime-profiles', owner],
    queryFn: assistantApi.runtimeProfiles,
    enabled: canUseSession && usesDsh,
    retry: false,
  })
  const scope = policy.runtimeScope
  const profileId = current?.metadata?.runtimeProfileId ?? ''
  const runtimeProfile = resolveEffectiveRuntimeProfile(
    runtimeProfiles.isSuccess ? runtimeProfiles.data : undefined,
    policy.mode,
    profileId,
  )

  const updateSession = (sessionId: string, session: typeof detail.data) => {
    client.setQueryData(['assistant-session', owner, ordinary, sessionId], session)
    client.setQueryData<typeof sessions.data>(['assistant-sessions', owner, ordinary], (items) =>
      session ? items?.map((item) => (item.id === sessionId ? session : item)) : items,
    )
    if (session && ordinary && sessionId === mainSessionId) {
      client.setQueryData(['ordinary-main', owner], session)
    }
  }
  const checkRuntimeProfile = async (sessionId: string, requested: string) => {
    if (owner !== selectAssistantOwner(useAppStore.getState())) return
    setProfileChecks((checks) => ({ ...checks, [sessionId]: { requested, status: 'checking' } }))
    const queryKey = ['assistant-session', owner, ordinary, sessionId]
    await client.cancelQueries({ queryKey, exact: true })
    if (owner !== selectAssistantOwner(useAppStore.getState())) return
    try {
      const session = await readConversation(() => assistantApi.session(sessionId, !ordinary))
      if (owner !== selectAssistantOwner(useAppStore.getState())) return
      updateSession(sessionId, session)
      const status =
        session && (session.metadata?.runtimeProfileId ?? '') === requested ? 'saved' : 'observed'
      setProfileChecks((checks) => ({ ...checks, [sessionId]: { requested, status } }))
    } catch {
      if (owner !== selectAssistantOwner(useAppStore.getState())) return
      setProfileChecks((checks) => ({ ...checks, [sessionId]: { requested, status: 'unavailable' } }))
    }
  }
  const selectProfile = useMutation({
    mutationFn: ({ sessionId, profileId }: { sessionId: string; profileId: string }) =>
      assistantApi.selectRuntimeProfile(sessionId, profileId),
    onSuccess: async (session, { sessionId }) => {
      await client.cancelQueries({
        queryKey: ['assistant-session', owner, ordinary, sessionId],
        exact: true,
      })
      if (owner !== selectAssistantOwner(useAppStore.getState())) return
      updateSession(sessionId, session)
      setProfileChecks((checks) => ({
        ...checks,
        [sessionId]: { requested: session.metadata?.runtimeProfileId ?? '', status: 'saved' },
      }))
    },
    onError: (_error, { sessionId, profileId }) => checkRuntimeProfile(sessionId, profileId),
  })
  const selectingCurrentProfile =
    selectProfile.isPending && selectProfile.variables?.sessionId === id
  const canOpenProfileSettings = Boolean(
    serverUrl && bootstrap?.permissionSnapshot.permissionKeys.includes('settings.ai.view'),
  )
  const openProfileSettings = (targetProfileId: string) => {
    const target = new URL('/ai-workbench/model-settings', serverUrl)
    target.searchParams.set('runtimeProfile', targetProfileId)
    void openBrowserURL(target.href).catch(() => message.error('无法在浏览器中打开运行配置'))
  }

  const taskQueryKey = ordinary
    ? ['assistant-tasks', owner, true, id]
    : ['assistant-tasks', owner, false]
  const tasks = useQuery({
    queryKey: taskQueryKey,
    queryFn: () => (ordinary ? assistantApi.chatTasks(id) : assistantApi.tasks()),
    enabled: ordinary ? canUseSession && Boolean(id) : canUseAgent,
    refetchInterval: 5000,
  })
  const artifacts = useQuery({
    queryKey: ['assistant-artifacts', owner],
    queryFn: assistantApi.artifacts,
    enabled: canUseAgent && inspectorTab === 'results',
    refetchInterval: 5000,
  })

  const activeRun = tasks.data?.find(
    (run) => run.sessionId === id && !isReadOnlyRun(run) && isActiveRun(run),
  )
  const cancellingRun = tasks.data?.find(
    (run) => run.sessionId === id && !isReadOnlyRun(run) && isCancellationPending(run),
  )
  const progressRun =
    activeRun ?? tasks.data?.find((run) => run.sessionId === id && isReadOnlyRun(run))

  const refreshTerminalMessages = useCallback(
    async (runId: string, sessionId: string) => {
      if (runMessageStates.current.get(runId) === 'refreshed') return
      runMessageStates.current.set(runId, 'refreshed')
      const queryKey = ['assistant-messages', owner, sessionId]
      // Discard an in-flight read which may predate the durable final reply.
      await client.cancelQueries({ queryKey, exact: true })
      await client.invalidateQueries({ queryKey, exact: true })
    },
    [client, owner],
  )

  const requestRecovery = useRequestRecovery(
    owner,
    id,
    canUseSession && Boolean(id) && !pending[id],
    taskQueryKey,
    tasks.data,
    (run) => {
      const session = run.sessionId
      if (!session || session !== id) return
      const terminal = isTerminalRun(run)
      if (terminal) {
        void refreshTerminalMessages(run.id, session)
      } else {
        void client.invalidateQueries({
          queryKey: ['assistant-messages', owner, session],
          exact: true,
        })
      }
      if (isReadOnlyRun(run) || terminal) {
        if (runIds.current[session] && runIds.current[session] !== run.id) return
        delete runIds.current[session]
        delete requests.current[session]
        setStopping((values) => (values[session] ? { ...values, [session]: false } : values))
      } else {
        runIds.current[session] = run.id
      }
    },
  )

  const knownRun = tasks.data?.find((run) => run.sessionId === id && run.id === runIds.current[id])
  const awaitingTerminal = Boolean(
    runIds.current[id] && (!knownRun || (!isReadOnlyRun(knownRun) && !isTerminalRun(knownRun))),
  )
  const isStopping = Boolean(stopping[id] || requestRecovery.cancellation || cancellingRun)
  const backgroundKey = `${owner}:${draftSessionKey}`
  const background = backgrounds[backgroundKey] ?? sessionBackground(current?.metadata)
  const setBackground = (selection: AssistantBackgroundSelection) =>
    setBackgrounds((values) => ({ ...values, [backgroundKey]: selection }))

  const messages = useQuery({
    queryKey: ['assistant-messages', owner, id],
    queryFn: () => readConversation(() => assistantApi.messages(id)),
    enabled: canUseSession && Boolean(id),
    refetchInterval: tasks.data?.some((run) => run.sessionId === id && isActiveRun(run))
      ? 2500
      : false,
  })

  const smartScroll = useSmartScroll({
    sessionId: id,
    messageCount: messages.data?.length ?? 0,
    liveText: live[id] || '',
  })

  useEffect(() => {
    if (!tasks.isSuccess) return
    let newestTerminal: WorkbenchAgentRun | undefined
    for (const run of tasks.data) {
      if (!run.sessionId || isReadOnlyRun(run)) continue
      if (isActiveRun(run) && !runMessageStates.current.has(run.id)) {
        runMessageStates.current.set(run.id, 'active')
      }
      if (!isTerminalRun(run)) continue
      if (runMessageStates.current.get(run.id) === 'active') {
        void refreshTerminalMessages(run.id, run.sessionId)
      }
      if (
        run.sessionId === id &&
        (!newestTerminal ||
          (run.queuedAt ?? run.createdAt ?? '') >
            (newestTerminal.queuedAt ?? newestTerminal.createdAt ?? ''))
      ) {
        newestTerminal = run
      }
    }
    if (!canUseSession || !newestTerminal || runMessageStates.current.has(newestTerminal.id)) return
    const terminalId = newestTerminal.id
    if (
      messages.data?.some(
        (item) =>
          (item.role === 'assistant' || isRunSystemReply(item)) &&
          item.metadata?.agentRunId === terminalId,
      )
    ) {
      runMessageStates.current.set(terminalId, 'refreshed')
      return
    }
    void refreshTerminalMessages(terminalId, id)
  }, [canUseSession, id, messages.data, refreshTerminalMessages, tasks.data, tasks.isSuccess])

  const conversationDenied = detailUnavailable || (Boolean(id) && messages.data === null)
  const composerLocked =
    !canUseSession ||
    conversationDenied ||
    Boolean(
      selectingCurrentProfile ||
        profileUnconfirmed ||
        (Boolean(id) &&
          (tasks.isPending ||
            tasks.isError ||
            awaitingTerminal ||
            isStopping ||
            activeRun ||
            pending[id] ||
            requestRecovery.pending ||
            requestRecovery.error ||
            current?.activity ||
            listedSession?.activity)),
    )

  const latestRun = tasks.data
    ?.filter((run) => run.sessionId === id)
    .sort((a, b) => (b.queuedAt ?? '').localeCompare(a.queuedAt ?? ''))[0]
  const runsById = useMemo(
    () => new Map((tasks.isError ? [] : (tasks.data ?? [])).map((run) => [run.id, run])),
    [tasks.data, tasks.isError],
  )
  const latestReply = messages.data?.filter((item) => item.role !== 'user').at(-1)
  const latestUser = messages.data?.filter((item) => item.role === 'user').at(-1)
  const latestMessage = messages.data?.at(-1)
  const durableMemoryDegraded = latestRun
    ? hasMemoryDegradation(latestRun) ||
      (latestReply?.metadata?.agentRunId === latestRun.id && hasMemoryDegradation(latestReply)) ||
      ((latestUser?.metadata?.agentRunId === latestRun.id ||
        latestRun.input?.requestMessageId === latestUser?.id) &&
        hasMemoryDegradation(latestUser))
    : hasMemoryDegradation(latestMessage) || (!latestMessage && hasMemoryDegradation(current))
  const memoryDegraded =
    memoryWarnings[id] === undefined
      ? durableMemoryDegraded
      : memoryWarnings[id] ||
        hasMemoryDegradation(knownRun) ||
        Boolean(knownRun && knownRun.id === latestRun?.id && durableMemoryDegraded)

  const openInspectorTab = useCallback(
    (tab: InspectorTab) => {
      if (ordinary && tab !== 'tasks') return
      if (!inspectorTab) {
        smartScroll.saveScrollPosition()
      }
      if (tab !== 'results') {
        setSelectedArtifact(undefined)
      }
      setInspectorTab(tab)
    },
    [inspectorTab, ordinary, smartScroll],
  )

  const closeInspector = useCallback(() => {
    setInspectorTab(null)
    setSelectedArtifact(undefined)
    smartScroll.restoreScrollPosition()
  }, [smartScroll])

  const toggleInspectorTab = useCallback(
    (tab: InspectorTab) => {
      if (ordinary && tab !== 'tasks') return
      if (inspectorTab === tab) {
        closeInspector()
      } else {
        openInspectorTab(tab)
      }
    },
    [closeInspector, inspectorTab, openInspectorTab, ordinary],
  )

  const openArtifactPreview = useCallback(
    (artifact: WorkbenchAnalysisArtifact) => {
      if (!inspectorTab) {
        smartScroll.saveScrollPosition()
      }
      setSelectedArtifact(artifact)
      setInspectorTab('results')
    },
    [inspectorTab, smartScroll],
  )

  const closeArtifactPreview = useCallback(() => {
    setSelectedArtifact(undefined)
  }, [])

  const openChat = useCallback(
    (sessionId: string) => {
      setParams({ session: sessionId })
      setInspectorTab(null)
      setSelectedArtifact(undefined)
      setTopicsOpen(false)
    },
    [setParams],
  )

  const archiveSession = useMutation({
    mutationFn: (sessionId: string) => assistantApi.archiveSession(sessionId),
    onSuccess: (_data, sessionId) => {
      client.setQueryData<typeof sessions.data>(['assistant-sessions', owner, ordinary], (items) =>
        items?.filter((item) => item.id !== sessionId),
      )
      void client.invalidateQueries({ queryKey: ['assistant-sessions', owner, ordinary] })
      if (sessionId === id) {
        setParams({})
        setInspectorTab(null)
        setSelectedArtifact(undefined)
      }
      message.success('已归档对话')
    },
    onError: (err: Error) => {
      message.error(err.message || '归档失败，请重试')
    },
  })

  const startNewChat = useCallback(() => {
    if (ordinary) {
      setParams({})
      setInspectorTab(null)
      setSelectedArtifact(undefined)
      setTopicsOpen(false)
      requestAnimationFrame(() => composerRef.current?.focus())
      return
    }
    setSideOpen(true)
  }, [ordinary, setParams])

  const side = useMutation({
    mutationFn: ordinary ? assistantApi.chatSide : assistantApi.side,
    onSuccess: (data) => {
      setSideOpen(false)
      setTitle('')
      openChat(data.id)
      void sessions.refetch()
    },
    onError: () => message.error('旁聊创建失败，请重试'),
  })

  const cancel = useMutation({
    mutationFn: async ({
      session,
      runId,
      requestId,
    }: {
      session: string
      runId: string
      requestId?: string
    }) => {
      const target = tasks.data?.find((run) => run.id === runId && run.sessionId === session)
      if (target && isReadOnlyRun(target)) {
        throw new Error('历史任务只读，请核对服务端状态')
      }
      streams.current[session]?.abort()
      if (requestId) requestRecovery.markCancelling(session, requestId, runId)
      else requestRecovery.markRunCancelling(session, runId)
      setStopping((values) => (values[session] ? { ...values, [session]: false } : values))
      const run = await assistantApi.cancel(runId)
      if (run?.id !== runId || run.sessionId !== session) {
        throw new Error('停止回执与原任务不匹配')
      }
      return run
    },
    onSuccess: (run) => {
      requestRecovery.settleCancellation(run)
      if (isTerminalRun(run) && run.sessionId && runIds.current[run.sessionId] === run.id) {
        delete runIds.current[run.sessionId]
        delete requests.current[run.sessionId]
        setStopping((values) => ({ ...values, [run.sessionId!]: false }))
      }
      const matchingTasks = {
        queryKey: ordinary
          ? ['assistant-tasks', owner, true, run.sessionId]
          : ['assistant-tasks', owner, false],
      }
      client.setQueriesData<WorkbenchAgentRun[]>(
        matchingTasks,
        (runs) => runs && [...runs.filter((item) => item.id !== run.id), run],
      )
      void client.invalidateQueries(matchingTasks)
      message.success(
        isTerminalRun(run) ? `任务状态：${statusNames[run.status]}` : '已请求取消，等待执行端确认',
      )
    },
    onError: () => message.error('任务取消失败，请检查最新状态'),
  })

  async function stop() {
    setStopping((values) => ({ ...values, [id]: true }))
    streams.current[id]?.abort()
    const recovery = requestRecovery.cancellation
    const local = requests.current[id]
    const requestId = recovery ? recovery.requestId : local?.recoverable ? local.id : undefined
    let runId = recovery?.runId || (awaitingTerminal ? runIds.current[id] : undefined)
    if (!runId && !requestId) runId = cancellingRun?.id ?? activeRun?.id
    try {
      if (!runId && requestId) {
        requestRecovery.markCancelling(id, requestId)
        setStopping((values) => ({ ...values, [id]: false }))
        const run = await assistantApi.findRequest(id, requestId)
        if (isReadOnlyRun(run) || isTerminalRun(run)) {
          requestRecovery.markCancelling(id, requestId, run.id)
          requestRecovery.settleCancellation(run)
          delete requests.current[id]
          setStopping((values) => ({ ...values, [id]: false }))
          return
        }
        runId = run.id
      }
      if (!runId) throw new Error('原任务尚未读取')
      runIds.current[id] = runId
      await cancel.mutateAsync({ session: id, runId, requestId })
    } catch {
      message.error('取消未确认，请重试停止；输入保持锁定。')
    }
  }

  useEffect(() => {
    const run = knownRun
    if (!run || (!isTerminalRun(run) && !isReadOnlyRun(run))) return
    delete runIds.current[id]
    if (stopping[id]) {
      delete requests.current[id]
      setStopping((values) => ({ ...values, [id]: false }))
    }
  }, [knownRun, id, stopping])

  useEffect(() => {
    if (!conversationDenied) return
    streams.current[id]?.abort()
    setLive((values) => (values[id] ? { ...values, [id]: '' } : values))
  }, [conversationDenied, id])

  useEffect(
    () => () => {
      Object.values(streams.current).forEach((controller) => controller.abort())
    },
    [],
  )

  async function attachFiles(files: File[], isFolder: boolean) {
    const target = id || (isNewChatDraft ? draftSessionKey : '')
    if (!target || preparingFiles || pending[target]) return
    const existing = chatAttachments[target] ?? []
    if (existing.length >= MAX_TEXT_ATTACHMENTS) {
      void message.warning(`最多添加 ${MAX_TEXT_ATTACHMENTS} 个文本附件。`)
      return
    }
    setPreparingFiles(true)
    try {
      const batch = isFolder
        ? await readFolderAttachments(files, existing.length)
        : await readTextAttachments(files, existing.length)
      if (batch.attachments.length > 0) {
        setChatAttachments((values) => ({
          ...values,
          [target]: [...(values[target] ?? []), ...batch.attachments],
        }))
      }
      if (batch.attachments.length === 0) {
        void message.warning(
          batch.firstError ||
            (isFolder
              ? '所选文件夹中未找到支持的 UTF-8 文本或代码文件。'
              : '所选文件不符合文本附件要求。'),
        )
      } else if (batch.skippedCount > 0 || batch.truncatedCount > 0) {
        const parts = [`已添加 ${batch.attachments.length} 个文件`]
        if (batch.skippedCount > 0) {
          parts.push(`跳过 ${batch.skippedCount} 个不支持、二进制或超限文件`)
        }
        if (batch.truncatedCount > 0) {
          parts.push(`已达最多 ${MAX_TEXT_ATTACHMENTS} 个附件上限，忽略 ${batch.truncatedCount} 个文件`)
        }
        void message.warning(parts.join('，'))
      }
      composerRef.current?.focus()
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : '文件解析失败')
    } finally {
      setPreparingFiles(false)
    }
  }

  function removeAttachment(attachmentId: string) {
    const target = id || (isNewChatDraft ? draftSessionKey : '')
    if (!target) return
    setChatAttachments((values) => {
      const next = (values[target] ?? []).filter((item) => item.id !== attachmentId)
      return { ...values, [target]: next.length > 0 ? next : undefined }
    })
  }

  async function attachImage(file: File) {
    const target = id || (isNewChatDraft ? draftSessionKey : '')
    if (!target || preparingImage || pending[target]) return
    setPreparingImage(true)
    try {
      if (appearanceDrafts[target]?.kind === 'avatar') {
        const image = await prepareAssistantAvatar(file)
        setAppearanceDrafts((values) => ({
          ...values,
          [target]: { ...values[target], kind: 'avatar', image },
        }))
        setDrafts((values) => ({
          ...values,
          [target]:
            values[target]?.trim() && values[target]?.trim() !== '把虚拟形象改成'
              ? values[target]
              : '用这张图片作为你的头像',
        }))
      } else {
        const image = await prepareChatImage(file)
        setChatImages((values) => ({ ...values, [target]: [image] }))
      }
      composerRef.current?.focus()
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : '图片处理失败')
    } finally {
      setPreparingImage(false)
    }
  }

  const openMesh = useCallback(
    (
      tab: MeshEntry['tab'],
      selection: Omit<MeshEntry, 'tab' | 'key'> = {},
    ) => {
      if (!inspectorTab) {
        smartScroll.saveScrollPosition()
      }
      setMeshEntry((entry) => ({ tab, key: (entry?.key ?? 0) + 1, ...selection }))
      setInspectorTab('mesh')
    },
    [inspectorTab, smartScroll],
  )

  function submitComposer() {
    const activeMention = mentionTargets[draftSessionKey]
    if (meshEnabled && activeMention) {
      const questionText = drafts[draftSessionKey]?.trim() || ''
      setMentionTargets((values) => ({ ...values, [draftSessionKey]: undefined }))
      openMesh('find', { query: activeMention.name, question: questionText })
      return
    }
    const mention = meshEnabled
      ? drafts[draftSessionKey]?.trim().match(/^@([^\s@]{0,120})(?:\s+([\s\S]*))?$/)
      : undefined
    if (mention) {
      openMesh('find', { query: mention[1], question: mention[2]?.trim() })
      return
    }
    void send()
  }

  useEffect(() => {
    const requestedMesh = params.get('mesh')
    if (
      !meshEnabled ||
      (requestedMesh !== 'inbox' && requestedMesh !== 'find' && requestedMesh !== 'sent')
    ) {
      return
    }
    const requestedQuery = params.get('query') || undefined
    setMeshEntry((entry) => ({
      tab: requestedMesh,
      query: requestedMesh === 'find' ? requestedQuery : undefined,
      key: (entry?.key ?? 0) + 1,
    }))
    setInspectorTab('mesh')
    const next = new URLSearchParams(params)
    next.delete('mesh')
    next.delete('query')
    setParams(next, { replace: true })
  }, [meshEnabled, params, setParams])

  const workspacePreview = useMutation({
    mutationFn: previewMeshWorkspace,
    retry: false,
    onSuccess: (summary) => {
      if (summary.status !== 'preview') return
      const text = `${summary.truncated ? '已扫描部分条目：' : '所选工作区：'}${summary.files} 个文件、${summary.directories} 个目录。`
      modal.confirm({
        title: '工作区摘要',
        content: text,
        okText: '带入工作进度',
        cancelText: '关闭',
        onOk: () => openMesh('assets', { workspaceSummary: text }),
      })
    },
    onError: () => void message.error('无法读取所选工作区摘要。'),
  })

  async function send(
    content = drafts[draftSessionKey]?.trim(),
    taskIntent: WorkbenchTaskIntent = { capabilities: [] },
    appearance = appearanceDrafts[draftSessionKey],
  ): Promise<boolean> {
    if (!canUseSession || !content || composerLocked) return false
    if (ordinary && appearance) return false
    let targetId = id
    let createdDraftSession = false
    if (!targetId) {
      if (!isNewChatDraft || creatingDraftSession.current) return false
      creatingDraftSession.current = true
      try {
        const created = await assistantApi.chatSide(deriveChatSessionTitle(content))
        targetId = created.id
        createdDraftSession = true
        client.setQueryData(['assistant-session', owner, true, targetId], created)
        client.setQueryData<typeof sessions.data>(['assistant-sessions', owner, true], (items) => {
          const existing = items ?? []
          return existing.some((item) => item.id === targetId) ? existing : [created, ...existing]
        })
        void client.invalidateQueries({ queryKey: ['assistant-sessions', owner, true] })
        const draftBg = backgrounds[`${owner}:${draftSessionKey}`] ?? background
        setBackgrounds((values) => ({ ...values, [`${owner}:${targetId}`]: draftBg }))
        setParams({ session: targetId }, { replace: true })
      } catch (error) {
        message.error(error instanceof Error ? error.message : '新建对话失败，请重试')
        return false
      } finally {
        creatingDraftSession.current = false
      }
    }
    if (streams.current[targetId]) return false
    const explicitTask = Boolean(taskIntent.capabilities?.length)
    const useDshForTurn = usesDsh || explicitTask
    const activeBackground = createdDraftSession
      ? (backgrounds[`${owner}:${draftSessionKey}`] ?? background)
      : background
    const activeImages = chatImages[targetId] ?? (createdDraftSession ? chatImages[draftSessionKey] : undefined)
    const activeAttachments =
      chatAttachments[targetId] ??
      (createdDraftSession ? chatAttachments[draftSessionKey] : undefined)
    const input = {
      content,
      assistantTask: explicitTask ? undefined : appearance,
      mode: 'general',
      ...(useDshForTurn
        ? { taskIntent, modelPreferences: activeBackground.modelPreferences ?? {} }
        : {}),
      knowledgeContext: {
        enabled: Boolean(activeBackground.knowledgeBaseIds?.length),
        knowledgeBaseIds: activeBackground.knowledgeBaseIds ?? [],
      },
      contextSelection: {
        memoryIds: activeBackground.memoryIds ?? [],
        images: activeImages,
        ...(activeAttachments?.length ? { attachments: activeAttachments } : {}),
      },
      agentProviderId: explicitTask ? 'dsh' : undefined,
    }
    const selection = JSON.stringify(input)
    const controller = new AbortController()
    const request =
      requests.current[targetId]?.content === selection
        ? requests.current[targetId]
        : { content: selection, id: crypto.randomUUID(), recoverable: !appearance && useDshForTurn }
    requests.current[targetId] = request
    if (request.recoverable) {
      try {
        requestRecovery.remember(targetId, request.id)
      } catch (error) {
        message.error(error instanceof Error ? error.message : '无法保存任务恢复标识')
        return false
      }
    }
    delete runIds.current[targetId]
    setMemoryWarnings((items) => ({ ...items, [targetId]: false }))
    streams.current[targetId] = controller
    setPending((items) => ({ ...items, [targetId]: true }))
    setChatImages((values) => ({
      ...values,
      [targetId]: undefined,
      ...(createdDraftSession ? { [draftSessionKey]: undefined } : {}),
    }))
    setChatAttachments((values) => ({
      ...values,
      [targetId]: undefined,
      ...(createdDraftSession ? { [draftSessionKey]: undefined } : {}),
    }))
    if (!taskIntent.capabilities?.length) {
      setDrafts((items) => ({
        ...items,
        [targetId]: '',
        ...(createdDraftSession ? { [draftSessionKey]: '' } : {}),
      }))
    }
    setLive((items) => ({ ...items, [targetId]: '' }))
    setStreamingRuntime((items) => ({ ...items, [targetId]: undefined }))
    let profileChanged = false
    let appearanceFailed = false
    let acceptanceSeen = false
    try {
      await streamAssistant(targetId, { ...input, requestId: request.id }, controller.signal, (event) => {
        if ('metadata' in event && event.metadata && typeof event.metadata === 'object') {
          const metadata = event.metadata as Record<string, unknown>
          if ('runtimeAssembly' in metadata || 'runtimeHooks' in metadata) {
            setStreamingRuntime((items) => ({
              ...items,
              [targetId]: {
                assembly: metadata.runtimeAssembly ?? items[targetId]?.assembly,
                hooks: metadata.runtimeHooks ?? items[targetId]?.hooks,
              },
            }))
          }
        }
        if (hasMemoryDegradation(event)) {
          setMemoryWarnings((items) => ({ ...items, [targetId]: true }))
        }
        acceptanceSeen = true
        if (event.type === 'agent.status' && event.runId) {
          if (event.providerKind !== 'native') {
            runIds.current[targetId] = event.runId
            if (!runMessageStates.current.has(event.runId)) {
              runMessageStates.current.set(event.runId, 'active')
            }
          }
          if (request.recoverable) {
            requestRecovery.acknowledge(
              targetId,
              request.id,
              false,
              event.runId,
              event.providerKind === 'native',
            )
          }
        }
        if (
          event.type === 'tool.completed' &&
          ['assistant.rename', 'assistant.avatar'].includes(event.toolCall.toolName) &&
          event.toolCall.status === 'success'
        ) {
          profileChanged = true
        }
        if (
          event.type === 'tool.completed' &&
          event.toolCall.toolName === 'assistant.avatar' &&
          event.toolCall.status === 'error'
        ) {
          appearanceFailed = true
        }
        if (event.type === 'message.delta') {
          setLive((items) => ({
            ...items,
            [targetId]: (items[targetId] || '') + event.contentDelta,
          }))
        }
        if (event.type === 'message.done') {
          setLive((items) => ({ ...items, [targetId]: event.content }))
        }
      })
      if (!controller.signal.aborted) delete requests.current[targetId]
      if (appearance && !appearanceFailed) {
        setAppearanceDrafts((values) => ({ ...values, [targetId]: undefined }))
      }
      if (appearanceFailed) {
        setDrafts((values) => ({ ...values, [targetId]: values[targetId] || content }))
      }
      return !appearanceFailed
    } catch (error) {
      if (
        !controller.signal.aborted &&
        !acceptanceSeen &&
        request.recoverable &&
        error instanceof ApiError &&
        (error.code === 'request_not_accepted' ||
          (error.status === 200 && error.code === 'agent_unsupported')) &&
        requestRecovery.discardUnaccepted(targetId, request.id)
      ) {
        delete requests.current[targetId]
      }
      setChatImages((values) => ({
        ...values,
        [targetId]: values[targetId] || input.contextSelection.images,
      }))
      if (appearance && !profileChanged) {
        setDrafts((items) => ({ ...items, [targetId]: items[targetId] || content }))
      }
      if (!controller.signal.aborted && owner === selectAssistantOwner(useAppStore.getState())) {
        if (!taskIntent.capabilities?.length) {
          setDrafts((items) => ({ ...items, [targetId]: items[targetId] || content }))
        }
        message.error(
          error instanceof Error ? error.message : '回复未完成，请重新读取消息后重试',
        )
      }
      // Do not replay a POST automatically: its message/task may already be persisted.
      return false
    } finally {
      delete streams.current[targetId]
      if (owner === selectAssistantOwner(useAppStore.getState())) {
        if (profileChanged) {
          setDrafts((values) => ({
            ...values,
            [targetId]: values[targetId] || heldDrafts[targetId] || '',
          }))
          setHeldDrafts((values) => ({ ...values, [targetId]: undefined }))
        }
        if (profileChanged || appearance) {
          await client.invalidateQueries({ queryKey: ['personal-assistant', owner] })
        }
        setPending((items) => ({ ...items, [targetId]: false }))
        await client.invalidateQueries({ queryKey: ['assistant-messages', owner, targetId] })
        if (!controller.signal.aborted) setLive((items) => ({ ...items, [targetId]: '' }))
        void tasks.refetch()
      }
    }
  }

  const allSessions = useMemo(
    () => [...(sessions.data ?? []), ...(!listedSession && current ? [current] : [])],
    [current, listedSession, sessions.data],
  )
  const sidebarSideTopics = useMemo(
    () =>
      allSessions
        .filter((item) => item.id !== mainSessionId)
        .map((item) => ({ id: item.id, title: item.title || t.sideChats })),
    [allSessions, mainSessionId, t.sideChats],
  )
  const setHostTopics = topicsHost.setTopics
  const handleSelectSidebarTopic = useCallback(
    (sessionId: string) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.set('session', sessionId)
          return next
        },
        { replace: true },
      )
      setInspectorTab(null)
      setSelectedArtifact(undefined)
      setTopicsOpen(false)
    },
    [setParams],
  )

  useEffect(() => {
    if (!topicsHost.hasHostSidebar) return
    if (!canChat || (!ordinary && !canUseAgent)) {
      setHostTopics(null)
      return
    }
    setHostTopics({
      ordinary,
      mainSessionId: mainSessionId || '',
      activeSessionId: id,
      sideTopics: sidebarSideTopics,
      onSelectSession: handleSelectSidebarTopic,
      onCreateSideTopic: startNewChat,
    })
    return () => setHostTopics(null)
  }, [
    canChat,
    canUseAgent,
    handleSelectSidebarTopic,
    id,
    mainSessionId,
    ordinary,
    setHostTopics,
    sidebarSideTopics,
    startNewChat,
    topicsHost.hasHostSidebar,
  ])

  // Keyboard shortcuts for Minimal-Focus navigation
  useEffect(() => {
    if (!canUseSession) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return
      if (event.key === '\\') {
        event.preventDefault()
        setTopicsOpen((open) => !open)
      } else if (event.shiftKey && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        startNewChat()
      } else if (event.key === '.') {
        event.preventDefault()
        if (inspectorTab) {
          closeInspector()
        } else {
          openInspectorTab('tasks')
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canUseSession, closeInspector, inspectorTab, openInspectorTab, startNewChat])

  const roots =
    tasks.data?.filter(
      (run) =>
        !run.parentRunId &&
        ((canUseSession && run.sessionId === id) ||
          (!ordinary && sessions.data?.some((session) => session.id === run.sessionId))),
    ) ?? []

  const activeRunCount = roots.filter((run) => !isReadOnlyRun(run) && isActiveRun(run)).length

  const canDeleteData = Boolean(
    assistant.data &&
      environment.data?.assistantId === assistant.data.id &&
      !environment.isError &&
      !environment.isFetching &&
      !environmentBusy &&
      environment.data.dataInitialized &&
      (environment.data.state === 'sleeping' ||
        (environment.data.state === 'deletion_unknown' &&
          deletionReconciled === `${environment.data.assistantId}:${environment.data.version}`)),
  )
  const deletionMatches = Boolean(
    canDeleteData &&
      deletionTarget &&
      deletionTarget.id === assistant.data?.id &&
      deletionTarget.name === assistant.data?.name &&
      deletionTarget.version === environment.data?.version &&
      deletionName === deletionTarget.name,
  )

  const focusComposer = useCallback((cursorEnd = false) => {
    const el = composerRef.current
    if (!el) return
    el.focus()
    if (cursorEnd) {
      const len = el.value.length
      el.setSelectionRange?.(len, len)
    }
  }, [])

  const startAppearancePrompt = useCallback(
    (kind: 'name' | 'avatar') => {
      const prefix = kind === 'name' ? '把你的名称改为 ' : '把虚拟形象改成 '
      setHeldDrafts((values) => ({
        ...values,
        [id]: values[id] ?? drafts[id] ?? '',
      }))
      setDrafts((values) => ({ ...values, [id]: prefix }))
      setAppearanceDrafts((values) => ({
        ...values,
        [id]: kind === 'avatar' ? { kind: 'avatar' } : undefined,
      }))
      setInspectorTab(null)
      setSelectedArtifact(undefined)
      requestAnimationFrame(() => focusComposer(true))
    },
    [drafts, focusComposer, id],
  )

  return {
    t,
    policy,
    bootstrap,
    owner,
    canChat,
    canUseAgent,
    canUseSession,
    canExportData,
    usesDsh,
    scope,
    meshEnabled,
    meshPending,
    setMeshPending,
    meshEntry,
    openMesh,

    id,
    draftSessionKey,
    isNewChatDraft,
    mainSessionId,
    current,
    listedSession,
    allSessions,
    sidebarSideTopics,
    detail,
    detailUnavailable,
    conversationDenied,
    sessions,
    main,
    access,
    requestAccess,
    assistant,
    messages,
    tasks,
    artifacts,
    roots,
    activeRunCount,
    runsById,

    inspectorTab,
    openInspectorTab,
    toggleInspectorTab,
    closeInspector,
    selectedArtifact,
    openArtifactPreview,
    closeArtifactPreview,
    publishDraft,
    setPublishDraft,

    topicsOpen,
    setTopicsOpen,
    sideOpen,
    setSideOpen,
    title,
    setTitle,
    side,
    archiveSession,
    startNewChat,
    openChat,

    professionalOpen,
    setProfessionalOpen,
    memoryDraft,
    setMemoryDraft,

    composerRef,
    imagePickerRef,
    focusComposer,
    drafts,
    setDrafts,
    heldDrafts,
    setHeldDrafts,
    appearanceDrafts,
    setAppearanceDrafts,
    chatImages,
    setChatImages,
    chatAttachments,
    preparingFiles,
    attachFiles,
    removeAttachment,
    mentionTargets,
    setMentionTargets,
    preparingImage,
    attachImage,
    backgroundKey,
    background,
    setBackground,
    composerLocked,

    live,
    pending,
    streamingRuntime,
    knownRun,
    latestRun,
    activeRun,
    awaitingTerminal,
    progressRun,
    isStopping,
    memoryDegraded,
    requestRecovery,
    send,
    submitComposer,
    stop,
    cancel,
    workspacePreview,

    runtimeProfiles,
    profileId,
    runtimeProfile,
    profileCheck,
    selectProfile,
    selectingCurrentProfile,
    checkRuntimeProfile,
    canOpenProfileSettings,
    openProfileSettings,

    environment,
    personalVMPending,
    environmentTemplates,
    environmentTemplate,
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
    startAppearancePrompt,

    smartScroll,
  }
}
