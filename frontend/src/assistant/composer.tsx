import { useMemo, useState, type RefObject } from 'react'
import {
  BookOutlined,
  ExperimentOutlined,
  FolderOpenOutlined,
} from '@ant-design/icons'
import {
  ChatComposer,
  extractMentionQuery,
  type ChatComposerExtraMenuItem,
  type ChatMentionTarget,
  type ChatSlashCommand,
} from '@opensoha/chat-ui'
import type {
  WorkbenchImageAttachment,
  WorkbenchMessage,
  WorkbenchModelPreferences,
  WorkbenchTextAttachment,
} from '@opensoha/contracts/gen/ts/sohaapi'
import { useQuery } from '@tanstack/react-query'
import { assistantApi, type AssistantChatTask } from '@/assistant-api'
import {
  AssistantBackgroundModals,
  type AssistantBackgroundSelection,
} from '@/assistant-background'
import { meshApi, type MeshAssistant } from '@/assistant-mesh-api'
import type { InspectorTab } from '@/assistant/use-assistant-controller'
import { useAssistantText } from '@/i18n/assistant-i18n'
import { selectAssistantOwner, useAppStore } from '@/store'

export function AssistantComposer({
  sessionId,
  ordinary,
  meshEnabled,
  usesDsh,
  canReadMemory,
  canReadKnowledge,
  draft,
  onDraftChange,
  heldDraft,
  onRestoreHeldDraft,
  appearanceDraft,
  onClearAppearanceDraft,
  images,
  onClearImages,
  attachments,
  onRemoveAttachment,
  mentionTarget,
  onPickMention,
  onClearMention,
  background,
  onBackgroundChange,
  profilePreferences,
  lastAssistantMessage,
  composerLocked,
  pending,
  activeRun,
  awaitingTerminal,
  isStopping,
  cancelPending,
  preparingImage,
  preparingFiles,
  composerRef,
  imagePickerRef,
  onAttachImage,
  onAttachFiles,
  onAttachFolder,
  onSubmit,
  onStop,
  onOpenSideTopic,
  onOpenProfessionalTask,
  onOpenInspector,
  onOpenMesh,
  onPreviewWorkspace,
}: {
  sessionId: string
  ordinary: boolean
  meshEnabled: boolean
  usesDsh: boolean
  canReadMemory: boolean
  canReadKnowledge: boolean
  draft: string
  onDraftChange: (value: string) => void
  heldDraft?: string
  onRestoreHeldDraft: () => void
  appearanceDraft?: AssistantChatTask
  onClearAppearanceDraft: () => void
  images?: WorkbenchImageAttachment[]
  onClearImages: () => void
  attachments?: WorkbenchTextAttachment[]
  onRemoveAttachment: (attachmentId: string) => void
  mentionTarget?: MeshAssistant
  onPickMention: (colleague: MeshAssistant) => void
  onClearMention: () => void
  background: AssistantBackgroundSelection
  onBackgroundChange: (next: AssistantBackgroundSelection) => void
  profilePreferences?: WorkbenchModelPreferences
  lastAssistantMessage?: WorkbenchMessage
  composerLocked: boolean
  pending: boolean
  activeRun: boolean
  awaitingTerminal: boolean
  isStopping: boolean
  cancelPending: boolean
  preparingImage: boolean
  preparingFiles: boolean
  composerRef: RefObject<HTMLTextAreaElement>
  imagePickerRef: RefObject<HTMLInputElement>
  onAttachImage: (file: File) => Promise<void>
  onAttachFiles: (files: File[]) => Promise<void>
  onAttachFolder: (files: File[]) => Promise<void>
  onSubmit: () => void
  onStop: () => void
  onOpenSideTopic: () => void
  onOpenProfessionalTask: () => void
  onOpenInspector: (tab: InspectorTab) => void
  onOpenMesh: () => void
  onPreviewWorkspace: () => void
}) {
  const t = useAssistantText()
  const bootstrap = useAppStore((state) => state.bootstrap)
  const owner = useAppStore(selectAssistantOwner)
  const [knowledgeOpen, setKnowledgeOpen] = useState(false)
  const [memoryOpen, setMemoryOpen] = useState(false)

  const canObserveChat = bootstrap?.permissionSnapshot.permissionKeys.includes('observe.ai.chat') ?? false
  const catalog = useQuery({
    queryKey: ['assistant-catalog', owner],
    queryFn: assistantApi.catalog,
    enabled: usesDsh && canObserveChat,
  })

  const mentionQuery = !composerLocked && !pending && meshEnabled ? extractMentionQuery(draft) : null
  const mentionActive = mentionQuery !== null
  const colleagues = useQuery({
    queryKey: ['mesh-assistants-mentions', mentionQuery ?? ''],
    queryFn: () => meshApi.search(mentionQuery ?? ''),
    enabled: mentionActive,
    staleTime: 60_000,
    retry: false,
  })

  const colleaguesById = useMemo(
    () => new Map((colleagues.data ?? []).map((item) => [item.ownerId, item])),
    [colleagues.data],
  )

  const mentionTargets = useMemo<ChatMentionTarget[]>(
    () =>
      (colleagues.data ?? []).map((item) => ({
        ownerId: item.ownerId,
        name: item.name,
        intro: item.intro,
        away: item.away,
        topics: item.topics,
      })),
    [colleagues.data],
  )

  const slashCommands = useMemo<ChatSlashCommand[]>(
    () => [
      { id: 'new', command: '/new', label: ordinary ? '新建对话' : t.slashNewThread },
      { id: 'analysis', command: '/analysis', label: t.slashAnalysis },
      ...(canReadMemory ? [{ id: 'memory', command: '/memory', label: t.slashMemory }] : []),
      ...(canReadKnowledge ? [{ id: 'knowledge', command: '/knowledge', label: t.slashKnowledge }] : []),
      { id: 'tasks', command: '/tasks', label: t.slashTasks },
      ...(!ordinary ? [{ id: 'results', command: '/results', label: t.slashResults }] : []),
      ...(meshEnabled
        ? [
            { id: 'mesh', command: '/mesh', label: t.slashMesh },
            { id: 'workspace', command: '/workspace', label: t.slashWorkspace },
          ]
        : []),
    ],
    [canReadKnowledge, canReadMemory, meshEnabled, ordinary, t],
  )

  const executeSlashCommand = (command: ChatSlashCommand) => {
    onDraftChange('')
    switch (command.id) {
      case 'new':
        onOpenSideTopic()
        break
      case 'analysis':
        onOpenProfessionalTask()
        break
      case 'memory':
        setMemoryOpen(true)
        break
      case 'knowledge':
        setKnowledgeOpen(true)
        break
      case 'tasks':
        onOpenInspector('tasks')
        break
      case 'results':
        onOpenInspector('results')
        break
      case 'mesh':
        onOpenMesh()
        break
      case 'workspace':
        onPreviewWorkspace()
        break
    }
  }

  const extraMenuItems = useMemo<ChatComposerExtraMenuItem[]>(
    () => [
      {
        id: 'knowledge',
        label: '知识库',
        ariaLabel: '选择参考知识库',
        description: '引用企业知识库文档作为上下文',
        badge: background.knowledgeBaseIds?.length
          ? String(background.knowledgeBaseIds.length)
          : undefined,
        icon: <FolderOpenOutlined aria-hidden="true" />,
        onSelect: () => setKnowledgeOpen(true),
      },
      ...(canReadMemory
        ? [
            {
              id: 'memory',
              label: '个人记忆',
              ariaLabel: '个人记忆',
              description: '引用或保存跨对话偏好与事实',
              badge: background.memoryIds?.length
                ? String(background.memoryIds.length)
                : undefined,
              icon: <BookOutlined aria-hidden="true" />,
              onSelect: () => setMemoryOpen(true),
            },
          ]
        : []),
      {
        id: 'professional-task',
        label: t.professionalTask,
        description: '发起带步骤与成果产出的深度任务',
        icon: <ExperimentOutlined aria-hidden="true" />,
        disabled: !sessionId || composerLocked,
        onSelect: onOpenProfessionalTask,
      },
    ],
    [
      background.knowledgeBaseIds?.length,
      background.memoryIds?.length,
      canReadMemory,
      composerLocked,
      onOpenProfessionalTask,
      sessionId,
      t.professionalTask,
    ],
  )

  const contextChips =
    background.memoryIds?.length ||
    background.knowledgeBaseIds?.length ||
    attachments?.length ? (
      <>
        {background.memoryIds?.length ? (
          <span className="soha-chat-pill tabular-nums">记忆 · {background.memoryIds.length}</span>
        ) : null}
        {background.knowledgeBaseIds?.length ? (
          <span className="soha-chat-pill tabular-nums">
            知识库 · {background.knowledgeBaseIds.length}
          </span>
        ) : null}
        {attachments?.map((file) => (
          <span className="soha-chat-pill" key={file.id}>
            <span>{file.name}</span>
            <button
              aria-label={`移除文件 ${file.name}`}
              className="soha-chat-chip-remove"
              disabled={pending}
              onClick={() => onRemoveAttachment(file.id)}
              type="button"
            >
              ×
            </button>
          </span>
        ))}
      </>
    ) : undefined

  const showStop = pending || activeRun || awaitingTerminal || isStopping

  return (
    <>
      <ChatComposer
        appearanceDraft={
          appearanceDraft
            ? {
                hasImage: Boolean(appearanceDraft.image),
                imageUrl: appearanceDraft.image?.avatarPosterUrl,
                continueExisting: Boolean(appearanceDraft.useCurrentAvatar),
              }
            : undefined
        }
        catalogLoading={catalog.isPending}
        contextChips={contextChips}
        contextMetadata={lastAssistantMessage?.metadata}
        contextUsage={lastAssistantMessage?.metadata?.contextUsage}
        defaultPublicModel={catalog.data?.defaultPublicModel}
        disabled={!sessionId || composerLocked}
        draft={draft}
        extraMenuItems={extraMenuItems}
        heldDraft={heldDraft}
        imageInputRef={imagePickerRef}
        images={images}
        mentionEnabled={meshEnabled}
        mentionTarget={
          mentionTarget
            ? {
                ownerId: mentionTarget.ownerId,
                name: mentionTarget.name,
                intro: mentionTarget.intro,
                away: mentionTarget.away,
                topics: mentionTarget.topics,
              }
            : undefined
        }
        mentionTargets={mentionTargets}
        mode={ordinary ? 'chat' : 'heya'}
        modelOptions={catalog.data?.modelOptions}
        onAttachFiles={onAttachFiles}
        onAttachFolder={onAttachFolder}
        onAttachImage={onAttachImage}
        onClearAppearanceDraft={onClearAppearanceDraft}
        onClearMention={onClearMention}
        onDraftChange={onDraftChange}
        onExecuteSlash={executeSlashCommand}
        onPickMention={(picked) => {
          const colleague = colleaguesById.get(picked.ownerId)
          if (colleague) onPickMention(colleague)
        }}
        onPreferencesChange={(nextPrefs) =>
          onBackgroundChange({
            ...background,
            modelPreferences: nextPrefs,
          })
        }
        onRemoveImage={() => onClearImages()}
        onRestoreHeldDraft={onRestoreHeldDraft}
        onStop={onStop}
        onSubmit={() => onSubmit()}
        pending={pending}
        preferences={background.modelPreferences ?? {}}
        preparingFiles={preparingFiles}
        preparingImage={preparingImage}
        profilePreferences={profilePreferences}
        showModelPicker={usesDsh}
        showStop={showStop}
        slashCommands={slashCommands}
        stopDisabled={cancelPending}
        stopTitle={isStopping ? t.stopRetryTitle : t.stopCancelTitle}
        textareaRef={composerRef}
      />

      <AssistantBackgroundModals
        knowledgeOpen={knowledgeOpen}
        memoryOpen={memoryOpen}
        mode={ordinary ? 'chat' : 'heya'}
        onChange={onBackgroundChange}
        onKnowledgeOpenChange={setKnowledgeOpen}
        onMemoryOpenChange={setMemoryOpen}
        selection={background}
      />
    </>
  )
}
