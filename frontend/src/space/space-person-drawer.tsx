import {
  AppstoreOutlined,
  CloseOutlined,
  LinkOutlined,
  MessageOutlined,
  ReloadOutlined,
  UserOutlined,
} from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { Alert, App, Avatar, Button, Drawer, Skeleton, Tag, Typography } from 'antd'
import { useNavigate } from 'react-router-dom'
import { validateExternalHostedAppURL } from '@/api'
import { useSpaceText } from '@/i18n/space-i18n'
import { openBrowserURL } from '@/native/host'
import { useAppStore } from '@/store'
import { useHeyaAccess } from '@/use-heya-access'
import {
  spaceApi,
  type SpaceMapActivityState,
  type SpaceMapPerson,
  type SpaceMapPlacement,
  type SpaceMapShowcaseSource,
} from './space-api'

export interface SpacePersonSelection {
  floorId?: string
  floorName?: string
  seat?: SpaceMapPlacement
  person?: SpaceMapPerson
  unseatedUser?: {
    userId: string
    displayName: string
  }
}

function safeAvatarURL(raw: string | undefined, serverURL: string | undefined): string | undefined {
  const value = raw?.trim()
  if (!value) return undefined
  if (
    value.length <= 700_000 &&
    /^data:image\/(?:png|jpeg|webp);base64,[a-z\d+/]+={0,2}$/i.test(value)
  ) {
    return value
  }
  if (!serverURL) return undefined
  try {
    const server = new URL(serverURL)
    const parsed = new URL(value, server)
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.origin === server.origin)) {
      return parsed.toString()
    }
  } catch {
    return undefined
  }
  return undefined
}

export function SpacePersonShowcaseContent({
  selection,
  onClose,
}: {
  selection: SpacePersonSelection
  onClose: () => void
}) {
  const spaceText = useSpaceText()
  const navigate = useNavigate()
  const { message } = App.useApp()
  const serverURL = useAppStore((state) => state.host?.serverUrl)
  const { heyaEnabled } = useHeyaAccess()

  const userId = selection.person?.userId || selection.unseatedUser?.userId || ''
  const displayName =
    selection.person?.displayName ||
    selection.unseatedUser?.displayName ||
    selection.seat?.label ||
    userId
  const activity: SpaceMapActivityState = selection.person?.activity ?? 'unknown'
  const canQueryShowcase = Boolean(selection.floorId && selection.seat?.id && selection.person)

  const showcaseQuery = useQuery({
    queryKey: ['space-map', 'showcase', selection.floorId, selection.seat?.id],
    queryFn: () => spaceApi.getSeatShowcase(selection.floorId!, selection.seat!.id),
    enabled: canQueryShowcase,
    staleTime: 60_000,
    retry: false,
  })

  const activityCopy =
    activity === 'active'
      ? spaceText.activityActive
      : activity === 'inactive'
        ? spaceText.activityInactive
        : spaceText.activityUnknown

  const sourceLabel = (source: SpaceMapShowcaseSource) =>
    source === 'assistant_mesh' ? spaceText.assistantMeshSource : spaceText.appHostingSource

  const handleOpenWorks = () => {
    if (!userId) return
    navigate(`/portal?tab=colleague_works&author=${encodeURIComponent(userId)}`)
  }

  const handleAskAssistant = () => {
    const query = (selection.person?.displayName || selection.unseatedUser?.displayName || userId).trim()
    if (!query) return
    navigate(`/assistant?mesh=find&query=${encodeURIComponent(query)}`)
  }

  const handleOpenDemo = (accessUrl: string) => {
    try {
      const safe = validateExternalHostedAppURL(accessUrl, serverURL)
      void openBrowserURL(safe).catch(() => message.error(spaceText.loadFailed))
    } catch {
      message.error(spaceText.loadFailed)
    }
  }

  const showcase = showcaseQuery.data
  const hasShowcaseContent = Boolean(
    showcase &&
      (showcase.skills.length > 0 ||
        showcase.experienceCards.length > 0 ||
        showcase.demos.length > 0),
  )

  return (
    <div className="soha-solid-surface" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="space-person-header">
        <div className="space-person-identity">
          <Avatar
            alt={displayName}
            icon={<UserOutlined />}
            size={44}
            src={safeAvatarURL(selection.person?.avatarUrl, serverURL)}
          />
          <div style={{ minWidth: 0 }}>
            <h2 className="space-person-name">{displayName}</h2>
            <div className="space-person-seat-meta">
              {selection.floorName ? <Tag>{selection.floorName}</Tag> : null}
              {selection.seat ? (
                <Tag>{selection.seat.label}</Tag>
              ) : (
                <Tag color="default">{spaceText.unseatedFallback}</Tag>
              )}
            </div>
          </div>
        </div>
        <Button
          aria-label={spaceText.close}
          icon={<CloseOutlined />}
          onClick={onClose}
          size="small"
          type="text"
        />
      </div>

      {selection.unseatedUser && !selection.seat ? (
        <Alert
          className="space-unseated-banner"
          showIcon
          title={spaceText.unseatedFallback}
          type="info"
        />
      ) : null}

      {selection.person ? (
        <div className={`space-activity-badge${activity === 'active' ? ' is-active' : ''}`}>
          <span
            className={`space-legend-dot ${activity === 'active' ? 'active' : 'inactive'}`}
          />
          <span>{activityCopy}</span>
        </div>
      ) : null}

      {userId ? (
        <div
          className="space-person-actions"
          style={heyaEnabled ? undefined : { gridTemplateColumns: '1fr' }}
        >
          <Button
            icon={<AppstoreOutlined />}
            onClick={handleOpenWorks}
            size="middle"
          >
            {spaceText.viewColleagueWorks}
          </Button>
          {heyaEnabled ? (
            <Button
              icon={<MessageOutlined />}
              onClick={handleAskAssistant}
              size="middle"
              type="primary"
            >
              {spaceText.askColleagueAssistant}
            </Button>
          ) : null}
        </div>
      ) : null}

      {canQueryShowcase ? (
        <section className="space-showcase-section" aria-label={spaceText.showcaseTitle}>
          <div className="space-showcase-heading">
            <span>{spaceText.showcaseTitle}</span>
            <Button
              aria-label={spaceText.refresh}
              icon={<ReloadOutlined />}
              loading={showcaseQuery.isFetching}
              onClick={() => void showcaseQuery.refetch()}
              size="small"
              type="text"
            />
          </div>

          {showcaseQuery.isLoading ? (
            <Skeleton active paragraph={{ rows: 3 }} title={false} />
          ) : null}

          {showcaseQuery.isError ? (
            <Alert
              action={
                <Button onClick={() => void showcaseQuery.refetch()} size="small">
                  {spaceText.retry}
                </Button>
              }
              showIcon
              title={spaceText.showcaseError}
              type="warning"
            />
          ) : null}

          {showcase ? (
            <>
              {showcase.unavailableSources.length > 0 ? (
                <Alert
                  description={showcase.unavailableSources.map(sourceLabel).join(' · ')}
                  showIcon
                  title={spaceText.showcaseUnavailableSources}
                  type="warning"
                />
              ) : null}

              {!hasShowcaseContent ? (
                <Typography.Text type="secondary">{spaceText.showcaseEmpty}</Typography.Text>
              ) : null}

              {showcase.skills.length > 0 ? (
                <div>
                  <Typography.Text strong style={{ fontSize: 12 }}>
                    {spaceText.showcaseSkills}
                  </Typography.Text>
                  <ul className="space-showcase-list" style={{ marginTop: 6 }}>
                    {showcase.skills.map((item) => (
                      <li className="space-showcase-item" key={item.id}>
                        <span className="space-showcase-item-title">{item.title}</span>
                        {item.summary ? (
                          <span className="space-showcase-item-summary">{item.summary}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {showcase.experienceCards.length > 0 ? (
                <div>
                  <Typography.Text strong style={{ fontSize: 12 }}>
                    {spaceText.showcaseExperienceCards}
                  </Typography.Text>
                  <ul className="space-showcase-list" style={{ marginTop: 6 }}>
                    {showcase.experienceCards.map((item) => (
                      <li className="space-showcase-item" key={item.id}>
                        <span className="space-showcase-item-title">{item.title}</span>
                        {item.summary ? (
                          <span className="space-showcase-item-summary">{item.summary}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {showcase.demos.length > 0 ? (
                <div>
                  <Typography.Text strong style={{ fontSize: 12 }}>
                    {spaceText.showcaseDemos}
                  </Typography.Text>
                  <ul className="space-showcase-list" style={{ marginTop: 6 }}>
                    {showcase.demos.map((demo) => (
                      <li className="space-showcase-item" key={demo.id}>
                        <Button
                          icon={<LinkOutlined />}
                          onClick={() => handleOpenDemo(demo.accessUrl)}
                          size="small"
                          style={{ paddingInline: 0, justifyContent: 'flex-start' }}
                          type="link"
                        >
                          {demo.title}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}

export function SpacePersonDrawer({
  selection,
  wide,
  onClose,
}: {
  selection: SpacePersonSelection | null
  wide: boolean
  onClose: () => void
}) {
  const spaceText = useSpaceText()
  if (!selection) return null

  if (wide) {
    return (
      <aside aria-label={spaceText.seatDetailTitle} className="space-person-dock soha-solid-surface">
        <SpacePersonShowcaseContent onClose={onClose} selection={selection} />
      </aside>
    )
  }

  return (
    <Drawer
      onClose={onClose}
      open
      placement="right"
      size={360}
      title={spaceText.seatDetailTitle}
    >
      <SpacePersonShowcaseContent onClose={onClose} selection={selection} />
    </Drawer>
  )
}
