import type { RefObject } from 'react'
import { NewSideChatDialog, TopicDrawer as SharedTopicDrawer } from '@opensoha/chat-ui'
import type { AssistantSession } from '@/assistant-api'

export function TopicDrawer({
  ordinary = false,
  open,
  onOpenChange,
  portalContainer,
  mainSessionId,
  activeSessionId,
  isNewChatDraft = false,
  sessions,
  onSelectSession,
  onOpenNewThread,
  onArchiveSession,
  archivingId,
}: {
  ordinary?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  portalContainer: RefObject<HTMLElement | null>
  mainSessionId?: string
  activeSessionId: string
  isNewChatDraft?: boolean
  sessions: AssistantSession[]
  onSelectSession: (sessionId: string) => void
  onOpenNewThread: () => void
  onArchiveSession?: (sessionId: string) => void
  archivingId?: string
}) {
  return (
    <SharedTopicDrawer
      activeSessionId={activeSessionId}
      archivingId={archivingId}
      isNewChatDraft={isNewChatDraft}
      mainSessionId={mainSessionId}
      mode={ordinary ? 'chat' : 'heya'}
      onArchiveSession={onArchiveSession}
      onNewThread={onOpenNewThread}
      onOpenChange={onOpenChange}
      onSelectSession={onSelectSession}
      open={open}
      portalContainer={portalContainer}
      sessions={sessions.map((item) => ({
        id: item.id,
        title: item.title,
        conversationKind: item.metadata?.conversationKind,
        metadata: item.metadata,
      }))}
    />
  )
}

export function NewThreadDialog({
  open,
  onOpenChange,
  title,
  onTitleChange,
  loading,
  onCreate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  onTitleChange: (title: string) => void
  loading: boolean
  onCreate: () => void
}) {
  return (
    <NewSideChatDialog
      loading={loading}
      onCreate={onCreate}
      onOpenChange={onOpenChange}
      onTitleChange={onTitleChange}
      open={open}
      title={title}
    />
  )
}
