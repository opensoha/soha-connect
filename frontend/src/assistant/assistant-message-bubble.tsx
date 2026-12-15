import { memo, type ReactNode } from 'react'
import { ChatMessageBubble } from '@opensoha/chat-ui'
import type { WorkbenchImageAttachment, WorkbenchMessage } from '@opensoha/contracts/gen/ts/sohaapi'

export const AssistantMessageBubble = memo(function AssistantMessageBubble({
  item,
  authorLabel,
  avatar,
  images,
  reaction,
  backgroundNode,
  runtimeSummaryNode,
  appearanceNode,
  approvalsNode,
  isSystemReply,
  canRefineAsset,
  canSaveMemory,
  onQuote,
  onRefineAsset,
  onSaveMemory,
}: {
  item: WorkbenchMessage
  authorLabel: string
  avatar?: ReactNode
  images: WorkbenchImageAttachment[]
  reaction?: string
  backgroundNode?: ReactNode
  runtimeSummaryNode?: ReactNode
  appearanceNode?: ReactNode
  approvalsNode?: ReactNode
  isSystemReply: boolean
  canRefineAsset: boolean
  canSaveMemory: boolean
  onQuote: () => void
  onRefineAsset: () => void
  onSaveMemory: () => void
}) {
  return (
    <ChatMessageBubble
      appearanceNode={appearanceNode}
      approvalsNode={approvalsNode}
      authorLabel={authorLabel}
      avatar={avatar}
      backgroundNode={backgroundNode}
      canRefineAsset={canRefineAsset}
      canSaveMemory={canSaveMemory}
      content={item.content}
      images={images}
      isSystemReply={isSystemReply}
      messageId={item.id}
      onQuote={onQuote}
      onRefineAsset={onRefineAsset}
      onSaveMemory={onSaveMemory}
      reaction={reaction}
      role={item.role}
      runtimeSummaryNode={runtimeSummaryNode}
    />
  )
})
