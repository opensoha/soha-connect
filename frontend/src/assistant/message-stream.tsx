import { useMemo } from 'react'
import { ChatMessageStream, type ChatStarterPrompt, type useSmartScroll } from '@opensoha/chat-ui'
import type { WorkbenchAgentRun, WorkbenchMessage } from '@opensoha/contracts/gen/ts/sohaapi'
import { isDurableRun, isReadOnlyRun, type PersonalAssistant } from '@/assistant-api'
import { AssistantAvatar } from '@/assistant-profile'
import { RunTaskProgress } from '@/assistant-native-task'
import { MessageApprovals } from '@/assistant/approval-card'
import { AssistantMessageBubble } from '@/assistant/assistant-message-bubble'
import { MessageBackground } from '@/assistant/context-usage-popover'
import { ExecutionTimeline } from '@/assistant/execution-timeline'
import {
  isRunSystemReply,
  messageImages,
  messageReaction,
  type MeshEntry,
} from '@/assistant/use-assistant-controller'
import { useAssistantText } from '@/i18n/assistant-i18n'

export function MessageStream({
  sessionId,
  ordinary,
  assistant,
  messages,
  messagesPending,
  messagesError,
  sessionLoading,
  onRetryMessages,
  liveText,
  isPending,
  streamingRuntime,
  knownRun,
  latestRun,
  progressRun,
  tasksError,
  runsById,
  meshEnabled,
  canSaveMemory,
  smartScroll,
  onQuote,
  onOpenMesh,
  onSaveMemory,
  onPrefillStarter,
  onContinueAppearance,
  onUndoAppearance,
}: {
  sessionId: string
  ordinary: boolean
  assistant?: PersonalAssistant
  messages?: WorkbenchMessage[] | null
  messagesPending: boolean
  messagesError: boolean
  sessionLoading: boolean
  onRetryMessages: () => void
  liveText: string
  isPending: boolean
  streamingRuntime?: { assembly?: unknown; hooks?: unknown }
  knownRun?: WorkbenchAgentRun
  latestRun?: WorkbenchAgentRun
  progressRun?: WorkbenchAgentRun
  tasksError: boolean
  runsById: Map<string, WorkbenchAgentRun>
  meshEnabled: boolean
  canSaveMemory: boolean
  smartScroll: ReturnType<typeof useSmartScroll>
  onQuote: (content: string) => void
  onOpenMesh: (tab: MeshEntry['tab'], selection?: Omit<MeshEntry, 'tab' | 'key'>) => void
  onSaveMemory: (item: WorkbenchMessage) => void
  onPrefillStarter: (prompt: string) => void
  onContinueAppearance: () => void
  onUndoAppearance: (messageId: string) => void
}) {
  const t = useAssistantText()

  const starters = useMemo<ChatStarterPrompt[]>(
    () =>
      ordinary
        ? [
            {
              key: 'summarize',
              label: t.starterSummarize,
              description: t.starterSummarizeDesc,
              prompt: t.starterSummarizePrompt,
            },
            {
              key: 'write',
              label: t.starterDebug,
              description: t.starterDebugDesc,
              prompt: t.starterDebugPrompt,
            },
            {
              key: 'knowledge',
              label: t.starterKnowledge,
              description: t.starterKnowledgeDesc,
              prompt: t.starterKnowledgePrompt,
            },
            {
              key: 'plan',
              label: t.starterScript,
              description: t.starterScriptDesc,
              prompt: t.starterScriptPrompt,
            },
          ]
        : [t.starterPulse, t.starterTasks, t.starterAsset].map((prompt) => ({
            key: prompt,
            label: prompt,
            prompt,
          })),
    [ordinary, t],
  )

  const renderRuntimeSummary = (item: WorkbenchMessage) => {
    if (item.role !== 'assistant' && !isRunSystemReply(item)) return null
    const runId = item.metadata?.agentRunId
    const candidate = typeof runId === 'string' ? runsById.get(runId) : undefined
    const run = candidate?.sessionId === item.sessionId ? candidate : undefined
    return (
      <ExecutionTimeline
        fallback={run?.runtimeAssembly}
        hookOutcomes={run?.output?.runtimeHooks ?? item.metadata?.runtimeHooks}
        toolExecutions={run?.toolExecutions}
        value={item.metadata?.runtimeAssembly}
      />
    )
  }

  const showEmpty = !messagesPending && !messagesError && !messages?.length && !isPending && !liveText

  const trailingNode = (
    <>
      {!isPending &&
        !tasksError &&
        latestRun &&
        !messages?.some(
          (item) => item.role !== 'user' && item.metadata?.agentRunId === latestRun.id,
        ) && (
          <ExecutionTimeline
            hookOutcomes={latestRun.output?.runtimeHooks}
            toolExecutions={latestRun.toolExecutions}
            value={latestRun.runtimeAssembly}
          />
        )}
      {progressRun && isDurableRun(progressRun) ? (
        <RunTaskProgress key={progressRun.id} run={progressRun} />
      ) : null}
    </>
  )

  return (
    <ChatMessageStream
      empty={showEmpty}
      error={messagesError}
      liveText={liveText}
      loading={messagesPending || sessionLoading}
      mode={ordinary ? 'chat' : 'heya'}
      onRetry={onRetryMessages}
      onSelectStarter={(starter) => onPrefillStarter(starter.prompt ?? starter.label)}
      smartScroll={smartScroll}
      starters={starters}
      streaming={isPending || Boolean(liveText)}
      streamingAuthorAvatar={!ordinary ? <AssistantAvatar assistant={assistant} busy /> : undefined}
      streamingAuthorLabel={ordinary ? t.modeTagChat : assistant?.name || 'heya'}
      streamingTimelineNode={
        <ExecutionTimeline
          fallback={!tasksError ? knownRun?.runtimeAssembly : undefined}
          hookOutcomes={
            (!tasksError ? knownRun?.output?.runtimeHooks : undefined) ?? streamingRuntime?.hooks
          }
          toolExecutions={!tasksError ? knownRun?.toolExecutions : undefined}
          value={streamingRuntime?.assembly}
        />
      }
      trailingNode={trailingNode}
      welcomeDescription={ordinary ? t.emptyChatOrdinary : t.emptyChat}
    >
      {messages?.map((item) => {
        const reaction = item.role === 'user' ? messageReaction(messages || [], item) : undefined
        const runId = item.metadata?.agentRunId
        const matchedRun = typeof runId === 'string' ? runsById.get(runId) : undefined
        return (
          <AssistantMessageBubble
            appearanceNode={
              <AssistantAppearanceResult
                busy={isPending}
                metadata={item.metadata}
                onContinue={onContinueAppearance}
                onUndo={() => onUndoAppearance(item.id)}
              />
            }
            approvalsNode={
              <MessageApprovals
                item={item}
                readOnly={Boolean(matchedRun && isReadOnlyRun(matchedRun))}
              />
            }
            authorLabel={
              item.role === 'user'
                ? t.you
                : ordinary
                  ? t.modeTagChat
                  : assistant?.name || 'heya'
            }
            avatar={
              item.role === 'assistant' ? <AssistantAvatar assistant={assistant} /> : undefined
            }
            backgroundNode={<MessageBackground item={item} />}
            canRefineAsset={Boolean(
              meshEnabled &&
                item.sessionId === sessionId &&
                item.content.trim() &&
                (item.role === 'user' || item.role === 'assistant'),
            )}
            canSaveMemory={canSaveMemory}
            images={item.role === 'user' ? messageImages(item) : []}
            isSystemReply={isRunSystemReply(item)}
            item={item}
            key={item.id}
            onQuote={() => onQuote(item.content)}
            onRefineAsset={() =>
              onOpenMesh('assets', {
                sessionId,
                source: { messageIds: [item.id] },
              })
            }
            onSaveMemory={() => onSaveMemory(item)}
            reaction={reaction}
            runtimeSummaryNode={renderRuntimeSummary(item)}
          />
        )
      })}
    </ChatMessageStream>
  )
}

function AssistantAppearanceResult({
  metadata,
  busy,
  onContinue,
  onUndo,
}: {
  metadata?: Record<string, unknown>
  busy?: boolean
  onContinue: () => void
  onUndo: () => void
}) {
  const image = metadata?.assistantImage as
    | { avatarUrl?: string; avatarPosterUrl?: string }
    | undefined
  const source = image?.avatarPosterUrl || image?.avatarUrl
  const valid = source && /^data:image\/(png|jpeg|gif|webp);base64,/.test(source)
  const updated =
    metadata?.assistantProfileUpdated === true && Boolean(metadata.assistantProfileApplied)
  if (!valid && !updated) return null
  return (
    <div className="app-assistant-chat-result">
      {valid ? <img alt="助手形象" src={source} /> : null}
      {updated ? (
        <div className="app-assistant-chat-result-actions">
          <button
            className="app-assistant-btn is-secondary"
            disabled={busy}
            onClick={onContinue}
            type="button"
          >
            继续调整
          </button>
          <button
            className="app-assistant-btn is-ghost"
            disabled={busy}
            onClick={onUndo}
            type="button"
          >
            撤销这次更改
          </button>
        </div>
      ) : null}
    </div>
  )
}
