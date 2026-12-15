import { useMemo, useRef } from 'react'
import { ChatHostProvider, type ChatHostAdapter } from '@opensoha/chat-ui'
import '@opensoha/chat-ui/styles.css'
import { Alert, App, Button, Empty } from 'antd'
import { useSearchParams } from 'react-router-dom'
import { MemoryEditor } from '@/assistant-background'
import { WorkspaceAppPublishModal } from '@/assistant-app-publish'
import { ProfessionalTask } from '@/assistant-professional-task'
import { AssistantHeader } from '@/assistant/assistant-header'
import { AssistantComposer } from '@/assistant/composer'
import { MessageStream } from '@/assistant/message-stream'
import { NewThreadDialog, TopicDrawer } from '@/assistant/topic-drawer'
import { useAssistantController } from '@/assistant/use-assistant-controller'
import { WorkbenchInspector } from '@/assistant/workbench-inspector'
import { useText } from '@/i18n'
import { openBrowserURL } from '@/native/host'
import { selectAssistantOwner, useAppStore } from '@/store'
import './assistant.css'

export function AssistantPage({ ordinary = false }: { ordinary?: boolean }) {
  const owner = useAppStore(selectAssistantOwner)
  const text = useText()
  const [params] = useSearchParams()
  const effectiveOrdinary = ordinary || params.get('mode') === 'chat'
  return (
    <div className="page workspace-page workspace-page-canvas">
      <h1 className="visually-hidden">
        {effectiveOrdinary ? text.navChat : text.navHeya}
      </h1>
      <div className="workspace-canvas-body">
        <AssistantWorkspace key={`${owner}:${effectiveOrdinary}`} ordinary={effectiveOrdinary} />
      </div>
    </div>
  )
}

function AssistantWorkspace({ ordinary }: { ordinary: boolean }) {
  const ctrl = useAssistantController({ ordinary })
  const { message: appMessage } = App.useApp()
  const locale = useAppStore((state) => state.locale)
  const workspaceRootRef = useRef<HTMLElement>(null)
  const { t, bootstrap } = ctrl
  const hostAdapter = useMemo<ChatHostAdapter>(
    () => ({
      locale: locale === 'en_US' ? 'en_US' : 'zh_CN',
      portalContainer: workspaceRootRef,
      openExternalUrl: (url) => openBrowserURL(url),
      copyText: async (text) => {
        await navigator.clipboard.writeText(text)
      },
      notifySuccess: (msg) => void appMessage.success(msg),
      notifyWarning: (msg) => void appMessage.warning(msg),
      notifyError: (msg) => void appMessage.error(msg),
      strings: {
        topicsTitle: t.topicsTitle,
        closeDrawer: t.closeDrawer,
        filterTopicsPlaceholder: t.filterTopicsPlaceholder,
        noMatchingTopics: t.noMatchingTopics,
        newSideChat: t.newSideChat,
        newThreadPlaceholder: t.newThreadPlaceholder,
        cancel: t.cancel,
        create: t.create,
        mainChat: t.mainChat,
        sideChats: t.sideChats,
        modeTagChat: t.modeTagChat,
        toggleTopics: t.toggleTopics,
        shortcutTopics: t.shortcutTopics,
        inspectorTasks: t.inspectorTasks,
        inspectorResults: t.inspectorResults,
        inspectorMesh: t.inspectorMesh,
        inspectorMe: t.inspectorMe,
        meshButtonAria: t.meshButtonAria,
        closeInspector: t.inspectorClose,
        scrollToBottom: t.scrollToBottom,
        streamingJumpHint: t.streamingJumpHint,
        messagesLoadError: t.messagesLoadError,
        retry: t.retry,
        emptyChat: t.emptyChat,
        welcomeTitleChat: t.welcomeTitleChat,
        welcomeTitleHeya: t.welcomeTitleHeya,
        replying: t.replying,
        you: t.you,
        copyCode: t.copyCode,
        copyMessage: t.copyMessage,
        copied: t.copied,
        quoteReply: t.quoteReply,
        refineAsset: t.refineAsset,
        saveMemory: t.saveMemory,
        expandCode: t.expandCode,
        collapseCode: t.collapseCode,
        mentionHeading: t.mentionHeading,
        mentionAskAction: t.mentionAskAction,
        mentionChipPrefix: t.mentionChipPrefix,
        removeMention: t.removeMention,
        slashHeading: t.slashHeading,
        composerAria: t.composerAria,
        composerPlaceholder: t.composerPlaceholder,
        composerPlaceholderChat: t.composerPlaceholderChat,
        addContentAria: t.addContentAria,
        addImage: t.addImage,
        addImageAria: t.addImageAria,
        dropImageHint: t.dropImageHint,
        emoji: t.emoji,
        send: t.send,
        stop: t.stop,
        stopCancelTitle: t.stopCancelTitle,
        stopRetryTitle: t.stopRetryTitle,
        searchModelsPlaceholder: t.searchModelsPlaceholder,
        noMatchingModels: t.noMatchingModels,
        executionSteps: t.executionSteps,
        toolsExecuted: t.toolsExecuted,
        showRawPayload: t.showRawPayload,
      },
    }),
    [appMessage, locale, t],
  )
  const draftKey = ctrl.draftSessionKey
  const permissions = bootstrap?.permissionSnapshot.permissionKeys ?? []
  const canReadMemory = permissions.includes('ai.memory.view')
  const canReadKnowledge = permissions.includes('ai.knowledge.view')
  const canSaveMemory = Boolean(
    permissions.includes('ai.memory.update') && permissions.includes('ai.memory.view'),
  )

  if (!ctrl.canChat) {
    return (
      <div className="app-assistant-empty-state">
        <Empty description={t.noPermission} />
      </div>
    )
  }

  if (!ordinary && !ctrl.canUseAgent) {
    return (
      <section aria-label={t.heyaActivationLabel} className="app-assistant app-assistant-onboarding">
        <div className="app-assistant-onboarding-card soha-solid-surface">
          <img alt="Heya 嘿呀" height={84} src="/heya-avatar.svg" width={84} />
          <h2>Heya · 嘿呀</h2>
          <p>
            {ctrl.access.isError
              ? t.heyaActivationError
              : ctrl.access.isPending
                ? t.heyaActivationLoading
                : ctrl.access.data?.status === 'pending'
                  ? t.heyaActivationPending
                  : t.heyaActivationPrompt}
          </p>
          {ctrl.access.isError ? (
            <button
              className="app-assistant-btn is-secondary"
              onClick={() => void ctrl.access.refetch()}
              type="button"
            >
              {t.retry}
            </button>
          ) : (
            <button
              className="app-assistant-btn is-primary"
              disabled={!ctrl.access.data || ctrl.access.data.status === 'pending' || ctrl.requestAccess.isPending}
              onClick={() => ctrl.requestAccess.mutate()}
              type="button"
            >
              {t.heyaApply}
            </button>
          )}
        </div>
      </section>
    )
  }

  if (ctrl.sessions.isError || (!ordinary && ctrl.assistant.isError)) {
    return (
      <div className="app-assistant-empty-state">
        <Empty description={t.sessionsLoadError}>
          <Button
            onClick={() => {
              void ctrl.sessions.refetch()
              if (!ordinary) void ctrl.assistant.refetch()
            }}
          >
            {t.retry}
          </Button>
        </Empty>
      </div>
    )
  }

  if (
    ctrl.conversationDenied ||
    (!ordinary &&
      !ctrl.detail.isLoading &&
      !ctrl.sessions.isPending &&
      !ctrl.current &&
      ctrl.assistant.data)
  ) {
    return (
      <div className="app-assistant-empty-state">
        <Empty description={ordinary ? t.sessionDeniedChat : t.sessionDeniedHeya}>
          {ordinary ? (
            <Button onClick={ctrl.startNewChat}>新建对话</Button>
          ) : ctrl.mainSessionId && ctrl.id !== ctrl.mainSessionId ? (
            <Button onClick={() => ctrl.openChat(ctrl.mainSessionId!)}>
              {t.backToMainChat}
            </Button>
          ) : null}
          {ctrl.detail.isError || ctrl.messages.isError ? (
            <Button
              onClick={() => {
                if (ctrl.detail.isError) void ctrl.detail.refetch()
                else if (ctrl.canUseSession) void ctrl.messages.refetch()
              }}
            >
              {t.retry}
            </Button>
          ) : null}
        </Empty>
      </div>
    )
  }

  if (ctrl.detail.isError && !ctrl.current) {
    return (
      <div className="app-assistant-empty-state">
        <Empty description={t.sessionLoadError}>
          <Button onClick={() => void ctrl.detail.refetch()}>{t.retry}</Button>
        </Empty>
      </div>
    )
  }

  const lastAssistantMessage = [...(ctrl.messages.data ?? [])]
    .reverse()
    .find((item) => item.role !== 'user')

  return (
    <ChatHostProvider adapter={hostAdapter}>
      <section
        aria-label={t.workspaceLabel}
        className="soha-chat-root app-assistant"
        ref={workspaceRootRef}
      >
        <AssistantHeader
          activeRunCount={ctrl.activeRunCount}
          archived={Boolean(ctrl.current?.metadata?.archivedAt)}
          assistantName={ctrl.assistant.data?.name || 'heya'}
          canOpenProfileSettings={ctrl.canOpenProfileSettings}
          canUseSession={ctrl.canUseSession}
          composerLocked={ctrl.composerLocked}
          conversationDenied={ctrl.conversationDenied}
          inspectorTab={ctrl.inspectorTab}
          isMainSession={Boolean(ctrl.mainSessionId && ctrl.id === ctrl.mainSessionId)}
          isNewChatDraft={ctrl.isNewChatDraft}
          meshEnabled={ctrl.meshEnabled}
          meshPending={ctrl.meshPending}
          onManageProfile={ctrl.openProfileSettings}
          onNewThread={ctrl.startNewChat}
          onRecheckProfile={() =>
            ctrl.profileCheck && void ctrl.checkRuntimeProfile(ctrl.id, ctrl.profileCheck.requested)
          }
          onRetryRuntimeProfiles={() => void ctrl.runtimeProfiles.refetch()}
          onSelectProfile={(profileId) =>
            ctrl.selectProfile.mutate({ sessionId: ctrl.id, profileId })
          }
          onToggleInspector={ctrl.toggleInspectorTab}
          onToggleTopics={() => ctrl.setTopicsOpen((open) => !open)}
          ordinary={ordinary}
          portalContainer={workspaceRootRef}
          profileCheck={ctrl.profileCheck}
          profileId={ctrl.profileId}
          runtimeProfile={ctrl.runtimeProfile}
          runtimeProfilesData={ctrl.runtimeProfiles.data}
          runtimeProfilesError={ctrl.runtimeProfiles.isError}
          runtimeProfilesPending={ctrl.runtimeProfiles.isPending}
          runtimeProfilesSuccess={ctrl.runtimeProfiles.isSuccess}
          scope={ctrl.scope}
          selectingCurrentProfile={ctrl.selectingCurrentProfile}
          sessionTitle={ctrl.current?.title || ''}
          topicsOpen={ctrl.topicsOpen}
          usesDsh={ctrl.usesDsh}
        />

      <div className="app-assistant-alerts">
        {ctrl.requestRecovery.pending && !ctrl.pending[ctrl.id] ? (
          <Alert
            action={<Button onClick={ctrl.requestRecovery.recheck}>重新读取</Button>}
            description="正在读取原任务。关闭页面不会停止已经接收的任务。"
            title="任务提交结果未确认"
            type="warning"
          />
        ) : null}
        {ctrl.memoryDegraded ? (
          <Alert
            description="本次无法读取或自动保存的长期记忆不会作为已成功使用或保存；可以继续对话，稍后查看个人记忆状态。"
            title="长期记忆暂不可用，本次对话将继续"
            type="warning"
          />
        ) : null}
        {ctrl.detail.isError ? (
          <Alert
            action={<Button onClick={() => void ctrl.detail.refetch()}>重新读取会话</Button>}
            title="会话读取失败"
            type="error"
          />
        ) : null}
        {ctrl.tasks.isError ? (
          <Alert
            action={<Button onClick={() => void ctrl.tasks.refetch()}>重新读取任务</Button>}
            title="任务状态读取失败，暂不能发送新消息"
            type="error"
          />
        ) : null}
        {ctrl.requestRecovery.error ? (
          <Alert title={ctrl.requestRecovery.error} type="error" />
        ) : null}
        {ctrl.isStopping ? (
          <Alert
            action={
              <Button disabled={ctrl.cancel.isPending} onClick={() => void ctrl.stop()}>
                重试停止
              </Button>
            }
            description="已停止接收；部分结果保留，副作用尚未确认。"
            title="取消处理中，等待服务端终态"
            type="warning"
          />
        ) : null}
      </div>

      <div className="app-assistant-workspace">
        <div className="app-assistant-chat">
          <MessageStream
            assistant={ctrl.assistant.data}
            canSaveMemory={canSaveMemory}
            isPending={Boolean(ctrl.pending[ctrl.id])}
            knownRun={ctrl.knownRun}
            latestRun={ctrl.latestRun}
            liveText={ctrl.live[ctrl.id] || ''}
            meshEnabled={ctrl.meshEnabled}
            messages={ctrl.messages.data}
            messagesError={Boolean(ctrl.id) && ctrl.messages.isError}
            messagesPending={Boolean(ctrl.id) && ctrl.messages.isPending}
            onContinueAppearance={() => {
              ctrl.setDrafts((values) => ({
                ...values,
                [draftKey]: values[draftKey]
                  ? `${values[draftKey]}\n调整你的头像：`
                  : '调整你的头像：',
              }))
              ctrl.setAppearanceDrafts((values) => ({
                ...values,
                [draftKey]: { kind: 'avatar', useCurrentAvatar: true },
              }))
              ctrl.focusComposer(true)
            }}
            onOpenMesh={ctrl.openMesh}
            onPrefillStarter={(prompt) => {
              ctrl.setDrafts((values) => ({ ...values, [draftKey]: prompt }))
              ctrl.focusComposer(true)
            }}
            onQuote={(content) => {
              ctrl.setDrafts((values) => ({
                ...values,
                [draftKey]: `引用：${content.slice(0, 2000)}\n\n${values[draftKey] || ''}`,
              }))
              ctrl.focusComposer(true)
            }}
            onRetryMessages={() => void ctrl.messages.refetch()}
            onSaveMemory={(item) =>
              ctrl.setMemoryDraft({
                fact: item.content,
                refs: [
                  `soha://session/${encodeURIComponent(item.sessionId)}/message/${encodeURIComponent(item.id)}`,
                ],
              })
            }
            onUndoAppearance={(messageId) =>
              void ctrl.send(
                '撤销这次形象更改',
                { capabilities: [] },
                { kind: 'undo', messageId },
              )
            }
            ordinary={ordinary}
            progressRun={ctrl.progressRun}
            runsById={ctrl.runsById}
            sessionId={ctrl.id}
            sessionLoading={ordinary ? false : ctrl.assistant.isPending}
            smartScroll={ctrl.smartScroll}
            streamingRuntime={ctrl.streamingRuntime[ctrl.id]}
            tasksError={Boolean(ctrl.id) && ctrl.tasks.isError}
          />

          <AssistantComposer
            activeRun={Boolean(ctrl.activeRun)}
            appearanceDraft={ctrl.appearanceDrafts[draftKey]}
            attachments={ctrl.chatAttachments[draftKey]}
            awaitingTerminal={ctrl.awaitingTerminal}
            background={ctrl.background}
            cancelPending={ctrl.cancel.isPending}
            canReadKnowledge={canReadKnowledge}
            canReadMemory={canReadMemory}
            composerLocked={ctrl.composerLocked}
            composerRef={ctrl.composerRef}
            draft={ctrl.drafts[draftKey] || ''}
            heldDraft={ctrl.heldDrafts[draftKey]}
            imagePickerRef={ctrl.imagePickerRef}
            images={ctrl.chatImages[draftKey]}
            isStopping={ctrl.isStopping}
            lastAssistantMessage={lastAssistantMessage}
            mentionTarget={ctrl.mentionTargets[draftKey]}
            meshEnabled={ctrl.meshEnabled}
            onAttachFiles={(files) => ctrl.attachFiles(files, false)}
            onAttachFolder={(files) => ctrl.attachFiles(files, true)}
            onAttachImage={ctrl.attachImage}
            onBackgroundChange={ctrl.setBackground}
            onClearAppearanceDraft={() =>
              ctrl.setAppearanceDrafts((values) => ({ ...values, [draftKey]: undefined }))
            }
            onClearImages={() =>
              ctrl.setChatImages((values) => ({ ...values, [draftKey]: undefined }))
            }
            onClearMention={() =>
              ctrl.setMentionTargets((values) => ({ ...values, [draftKey]: undefined }))
            }
            onDraftChange={(nextValue) =>
              ctrl.setDrafts((values) => ({ ...values, [draftKey]: nextValue }))
            }
            onOpenInspector={ctrl.openInspectorTab}
            onOpenMesh={() => ctrl.openMesh('find')}
            onOpenProfessionalTask={() => ctrl.setProfessionalOpen(true)}
            onOpenSideTopic={ctrl.startNewChat}
            onPickMention={(colleague) =>
              ctrl.setMentionTargets((values) => ({ ...values, [draftKey]: colleague }))
            }
            onPreviewWorkspace={() => ctrl.workspacePreview.mutate()}
            onRemoveAttachment={ctrl.removeAttachment}
            onRestoreHeldDraft={() => {
              ctrl.setDrafts((values) => ({
                ...values,
                [draftKey]: ctrl.heldDrafts[draftKey] || '',
              }))
              ctrl.setHeldDrafts((values) => ({ ...values, [draftKey]: undefined }))
              ctrl.setAppearanceDrafts((values) => ({ ...values, [draftKey]: undefined }))
            }}
            onStop={() => void ctrl.stop()}
            onSubmit={ctrl.submitComposer}
            ordinary={ordinary}
            pending={Boolean(ctrl.pending[ctrl.id])}
            preparingFiles={ctrl.preparingFiles}
            preparingImage={ctrl.preparingImage}
            profilePreferences={ctrl.runtimeProfile?.modelPreferences}
            sessionId={draftKey}
            usesDsh={ctrl.usesDsh}
          />
        </div>

        <WorkbenchInspector
          controller={ctrl}
          ordinary={ordinary}
          portalContainer={workspaceRootRef}
        />
      </div>

      <TopicDrawer
        activeSessionId={ctrl.id}
        archivingId={ctrl.archiveSession.isPending ? ctrl.archiveSession.variables : undefined}
        isNewChatDraft={ctrl.isNewChatDraft}
        mainSessionId={ctrl.mainSessionId}
        onArchiveSession={ordinary ? (sid) => ctrl.archiveSession.mutate(sid) : undefined}
        onOpenChange={ctrl.setTopicsOpen}
        onOpenNewThread={ctrl.startNewChat}
        onSelectSession={ctrl.openChat}
        open={ctrl.topicsOpen}
        ordinary={ordinary}
        portalContainer={workspaceRootRef}
        sessions={ctrl.allSessions}
      />

      <NewThreadDialog
        loading={ctrl.side.isPending}
        onCreate={() => ctrl.side.mutate(ctrl.title.trim())}
        onOpenChange={ctrl.setSideOpen}
        onTitleChange={ctrl.setTitle}
        open={ctrl.sideOpen}
        title={ctrl.title}
      />

      {ctrl.professionalOpen ? (
        <ProfessionalTask
          key={`${ctrl.owner}:${draftKey}`}
          onClose={() => ctrl.setProfessionalOpen(false)}
          onSubmit={ctrl.send}
          pending={Boolean(ctrl.pending[ctrl.id])}
          toolset={ctrl.current?.metadata?.toolset}
        />
      ) : null}

      {ctrl.memoryDraft ? (
        <MemoryEditor
          initial={ctrl.memoryDraft}
          key={ctrl.backgroundKey}
          mode={ordinary ? 'chat' : 'heya'}
          onChange={(memoryIds) => ctrl.setBackground({ ...ctrl.background, memoryIds })}
          onClose={() => ctrl.setMemoryDraft(undefined)}
          selection={ctrl.background.memoryIds ?? []}
        />
      ) : null}

      <WorkspaceAppPublishModal
        draft={ctrl.publishDraft}
        onClose={() => ctrl.setPublishDraft(null)}
        open={Boolean(ctrl.publishDraft)}
      />
      </section>
    </ChatHostProvider>
  )
}
