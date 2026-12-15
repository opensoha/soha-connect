import { ApprovalCard } from '@opensoha/chat-ui'
import type { WorkbenchAgentRun, WorkbenchMessage } from '@opensoha/contracts/gen/ts/sohaapi'
import { useMutation, useQuery } from '@tanstack/react-query'
import { App } from 'antd'
import { assistantApi, isDurableRun, isReadOnlyRun } from '@/assistant-api'
import { selectAssistantOwner, useAppStore } from '@/store'

function approvalId(tool: {
  toolName: string
  output?: Record<string, unknown>
}) {
  const related = tool.output?.relatedIds as Record<string, unknown> | undefined
  const id = related?.approvalRequestId ?? related?.confirmationRequestId
  return tool.toolName === 'change.request' && typeof id === 'string' ? id : undefined
}

export function TaskApprovals({
  run,
}: {
  run: WorkbenchAgentRun
  messages?: WorkbenchMessage[]
}) {
  const ids = new Set<string>()
  for (const tool of run.toolExecutions ?? []) {
    const id = approvalId(tool)
    if (id) ids.add(id)
  }
  if (isDurableRun(run) && Array.isArray(run.output?.approvalRequestIds)) {
    for (const id of run.output.approvalRequestIds.slice(0, 8)) {
      if (typeof id === 'string' && id.length > 0) ids.add(id)
    }
  }
  return (
    <>
      {[...ids].map((id) => (
        <AssistantApproval
          continuesTask={isDurableRun(run) && !isReadOnlyRun(run)}
          id={id}
          key={id}
          readOnly={isReadOnlyRun(run)}
        />
      ))}
    </>
  )
}

export function MessageApprovals({
  item,
  readOnly,
}: {
  item: WorkbenchMessage
  readOnly?: boolean
}) {
  const metadata = item.metadata
  const agentStatus = metadata?.agentStatus
  const providerKind =
    agentStatus && typeof agentStatus === 'object' && 'providerKind' in agentStatus
      ? agentStatus.providerKind
      : undefined
  const historical =
    readOnly ||
    metadata?.executionReadOnly === true ||
    metadata?.agentStopReason === 'legacy_reconciliation_required' ||
    metadata?.agentProviderId === 'native' ||
    (typeof providerKind === 'string' && providerKind.trim().toLowerCase() === 'native')
  const tools = metadata?.toolExecutions
  const ids = Array.isArray(tools)
    ? tools.map(approvalId).filter((id): id is string => Boolean(id))
    : []
  return (
    <>
      {[...new Set(ids)].map((id) => (
        <AssistantApproval id={id} key={id} readOnly={historical} />
      ))}
    </>
  )
}

export function AssistantApproval({
  id,
  continuesTask = false,
  readOnly = false,
}: {
  id: string
  continuesTask?: boolean
  readOnly?: boolean
}) {
  const { message } = App.useApp()
  const owner = useAppStore(selectAssistantOwner)
  const permissions = useAppStore(
    (state) => state.bootstrap?.permissionSnapshot.permissionKeys ?? [],
  )
  const canView = permissions.includes('ai.gateway.approvals.view')

  const query = useQuery({
    queryKey: ['assistant-approval', owner, id],
    queryFn: () => assistantApi.approvals(id),
    enabled: canView,
    refetchInterval: (current) =>
      !current.state.data || current.state.data.status === 'pending' ? 4000 : false,
  })

  const decide = useMutation({
    mutationFn: (action: 'approve' | 'reject' | 'cancel') => assistantApi.decide(id, action),
    onSuccess: () => {
      void query.refetch()
      message.success('审批状态已更新')
    },
    onError: () => message.error('审批未完成，请核对最新状态与权限'),
  })

  return (
    <ApprovalCard
      actionPending={decide.isPending}
      approval={query.data}
      canApprove={permissions.includes('ai.gateway.approvals.approve')}
      canCancel={permissions.includes('ai.gateway.approvals.cancel')}
      canReject={permissions.includes('ai.gateway.approvals.reject')}
      canView={canView}
      continuesTask={continuesTask}
      error={query.isError}
      loading={query.isPending}
      onDecide={(action) => decide.mutate(action)}
      onRetry={() => void query.refetch()}
      readOnly={readOnly}
    />
  )
}
