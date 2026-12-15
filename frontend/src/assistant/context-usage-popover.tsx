import {
  ContextUsagePopover as SharedContextUsagePopover,
  MessageBackgroundPopover,
  TaskUsageDetails,
} from '@opensoha/chat-ui'
import type { WorkbenchMessage } from '@opensoha/contracts/gen/ts/sohaapi'

export function MessageBackground({ item }: { item: WorkbenchMessage }) {
  return <MessageBackgroundPopover metadata={item.metadata} />
}

export function ContextUsagePopover({ item }: { item?: WorkbenchMessage }) {
  return (
    <SharedContextUsagePopover
      contextSource={item ? <MessageBackground item={item} /> : undefined}
      metadata={item?.metadata}
      usageValue={item?.metadata?.contextUsage}
    />
  )
}

export function TaskUsage({ value }: { value: unknown }) {
  return <TaskUsageDetails value={value} />
}
