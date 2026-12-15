import type { RefObject } from 'react'
import { ChatHeader } from '@opensoha/chat-ui'
import type { AssistantRuntimeProfile } from '@/assistant-api'
import type { InspectorTab } from '@/assistant/use-assistant-controller'
import { useAssistantText } from '@/i18n/assistant-i18n'

export function AssistantHeader({
  ordinary,
  assistantName,
  sessionTitle,
  isMainSession,
  isNewChatDraft = false,
  topicsOpen,
  onToggleTopics,
  onNewThread,
  usesDsh,
  canUseSession,
  conversationDenied,
  archived,
  profileId,
  runtimeProfilesData,
  runtimeProfilesSuccess,
  runtimeProfilesPending,
  runtimeProfilesError,
  onRetryRuntimeProfiles,
  runtimeProfile,
  composerLocked,
  selectingCurrentProfile,
  profileCheck,
  onSelectProfile,
  onRecheckProfile,
  canOpenProfileSettings,
  onManageProfile,
  inspectorTab,
  onToggleInspector,
  activeRunCount,
  meshEnabled,
  meshPending,
  portalContainer,
}: {
  ordinary: boolean
  assistantName: string
  sessionTitle: string
  isMainSession: boolean
  isNewChatDraft?: boolean
  topicsOpen: boolean
  onToggleTopics: () => void
  onNewThread: () => void
  usesDsh: boolean
  canUseSession: boolean
  conversationDenied: boolean
  archived: boolean
  scope: 'chat' | 'heya'
  profileId: string
  runtimeProfilesData?: AssistantRuntimeProfile[]
  runtimeProfilesSuccess: boolean
  runtimeProfilesPending: boolean
  runtimeProfilesError: boolean
  onRetryRuntimeProfiles: () => void
  runtimeProfile?: AssistantRuntimeProfile
  composerLocked: boolean
  selectingCurrentProfile: boolean
  profileCheck?: { requested: string; status: 'checking' | 'unavailable' | 'saved' | 'observed' }
  onSelectProfile: (profileId: string) => void
  onRecheckProfile: () => void
  canOpenProfileSettings: boolean
  onManageProfile: (profileId: string) => void
  inspectorTab: InspectorTab | null
  onToggleInspector: (tab: InspectorTab) => void
  activeRunCount: number
  meshEnabled: boolean
  meshPending: number
  portalContainer?: RefObject<HTMLElement | null>
}) {
  const t = useAssistantText()
  const mode = ordinary ? 'chat' : 'heya'
  const displayTopic = isMainSession
    ? t.mainChat
    : ordinary && isNewChatDraft
      ? '新对话'
      : sessionTitle || t.preparing

  const statusStrip =
    !ordinary && usesDsh && canUseSession && !conversationDenied && (runtimeProfilesError || profileCheck) ? (
      <>
        {runtimeProfilesError ? (
          <button
            className="soha-chat-btn is-secondary"
            onClick={onRetryRuntimeProfiles}
            type="button"
          >
            运行配置读取失败，重试
          </button>
        ) : null}
        {profileCheck?.status === 'checking' ? (
          <span className="soha-chat-status-text">正在读取服务端运行配置…</span>
        ) : null}
        {profileCheck?.status === 'unavailable' ? (
          <div className="soha-chat-inline-banner is-warning" role="alert">
            <span>运行配置保存未确认，读取会话失败。确认前暂停发送。</span>
            <button className="soha-chat-btn is-secondary" onClick={onRecheckProfile} type="button">
              重试读取会话
            </button>
          </div>
        ) : null}
        {profileCheck?.status === 'observed' ? (
          <div className="soha-chat-inline-banner is-warning" role="alert">
            <span>已读取服务端运行配置，所选配置未生效。</span>
          </div>
        ) : null}
        {profileCheck?.status === 'saved' && profileId === profileCheck.requested ? (
          <span className="soha-chat-status-text">运行配置已保存，下一轮生效。</span>
        ) : null}
      </>
    ) : undefined

  return (
    <ChatHeader
      activeRunCount={activeRunCount}
      archived={archived}
      assistantName={assistantName}
      canManageProfile={canOpenProfileSettings}
      canUseSession={canUseSession}
      composerLocked={composerLocked}
      conversationDenied={conversationDenied}
      inspectorTab={inspectorTab}
      meshEnabled={meshEnabled}
      meshPending={meshPending}
      mode={mode}
      onManageProfile={onManageProfile}
      onNewThread={onNewThread}
      onSelectProfile={onSelectProfile}
      onToggleInspector={(tab) => onToggleInspector(tab as InspectorTab)}
      onToggleTopics={onToggleTopics}
      portalContainer={portalContainer}
      profileCheckStatus={profileCheck?.status}
      profileId={profileId}
      runtimeProfile={runtimeProfile}
      runtimeProfiles={runtimeProfilesData}
      runtimeProfilesLoading={runtimeProfilesPending}
      runtimeProfilesSuccess={runtimeProfilesSuccess}
      selectingProfile={selectingCurrentProfile}
      statusStrip={statusStrip}
      topicTitle={displayTopic}
      topicsOpen={topicsOpen}
      usesDsh={usesDsh}
    />
  )
}
