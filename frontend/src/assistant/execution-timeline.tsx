import {
  ExecutionTimeline as SharedExecutionTimeline,
  RuntimeProfileSelect,
} from '@opensoha/chat-ui'
import type { WorkbenchAgentRun } from '@opensoha/contracts/gen/ts/sohaapi'
import type { AssistantRuntimeProfile } from '@/assistant-api'

export function ExecutionTimeline({
  value,
  fallback,
  hookOutcomes,
  toolExecutions,
}: {
  value: unknown
  fallback?: unknown
  hookOutcomes?: unknown
  toolExecutions?: WorkbenchAgentRun['toolExecutions']
}) {
  return (
    <SharedExecutionTimeline
      fallback={fallback}
      hookOutcomes={hookOutcomes}
      toolExecutions={toolExecutions?.map((tool) => ({
        id: tool.id,
        toolName: tool.toolName,
        adapterId: tool.adapterId,
        status: tool.status,
      }))}
      value={value}
    />
  )
}

export function AssistantRuntimeProfileControl({
  profiles,
  scope,
  profileId,
  selected,
  disabled,
  loading,
  onChange,
  onManage,
}: {
  profiles?: AssistantRuntimeProfile[]
  scope: AssistantRuntimeProfile['scope']
  profileId: string
  selected?: AssistantRuntimeProfile
  disabled: boolean
  loading: boolean
  onChange: (profileId: string) => void
  onManage?: (profileId: string) => void
}) {
  return (
    <RuntimeProfileSelect
      disabled={disabled}
      loading={loading}
      onChange={onChange}
      onManage={onManage}
      profileId={profileId}
      profiles={profiles}
      scope={scope}
      selected={selected}
    />
  )
}
