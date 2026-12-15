import { useState } from 'react'
import {
  CheckOutlined,
  DownOutlined,
  InboxOutlined,
  NotificationOutlined,
  RobotOutlined,
  UpOutlined,
} from '@ant-design/icons'
import { Alert, Button, Skeleton, Tag } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  getAnnouncementInbox,
  listPortalInboxItems,
  markAnnouncementRead,
} from '@/api'
import { resolveBranding } from '@/branding'
import { useText } from '@/i18n'
import { Page, readableError } from '@/pages'
import { PortalWorkbench } from '@/portal-pages'
import { OnboardingChecklistCard } from '@/portal/onboarding-checklist-card'
import { useAppStore } from '@/store'
import { displayName } from '@/types'
import { useHeyaAccess } from '@/use-heya-access'

export function HomePage() {
  const text = useText()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [announcementsExpanded, setAnnouncementsExpanded] = useState(false)
  const connection = useAppStore((state) => state.connection)
  const session = useAppStore((state) => state.session)
  const bootstrap = useAppStore((state) => state.bootstrap)
  const user = bootstrap?.currentUser || session?.user
  const permissions = bootstrap?.permissionSnapshot.permissionKeys || []
  const canAccessPortal = permissions.includes('identity.portal.view')
  const { heyaEnabled } = useHeyaAccess()
  const canReadAnnouncements =
    permissions.includes('system.announcements.view') || canAccessPortal
  const branding = resolveBranding(bootstrap?.branding, text.appName)

  const announcementsQuery = useQuery({
    queryKey: ['announcements', 'inbox'],
    queryFn: () => getAnnouncementInbox(5),
    enabled: canReadAnnouncements && connection?.status === 'online',
  })
  const inboxSummaryQuery = useQuery({
    queryKey: ['portal', 'inbox', 'summary'],
    queryFn: () => listPortalInboxItems({ view: 'actionable', limit: 1 }),
    enabled: Boolean(session && canAccessPortal),
    staleTime: 60_000,
    retry: false,
  })
  const readMutation = useMutation({
    mutationFn: markAnnouncementRead,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['announcements', 'inbox'] }),
  })

  const actionableCount = inboxSummaryQuery.data?.counts.totalActionable ?? 0
  const announcements = announcementsQuery.data?.items ?? []
  const unreadAnnouncements = announcementsQuery.data?.unreadCount ?? 0
  const visibleAnnouncements = announcementsExpanded ? announcements : announcements.slice(0, 1)

  const showInboxPill = canAccessPortal && actionableCount > 0
  const quickHeaderPills =
    showInboxPill || heyaEnabled ? (
      <div className="home-quick-pills">
        {showInboxPill ? (
          <Button
            icon={<InboxOutlined />}
            onClick={() => navigate('/inbox')}
            size="small"
          >
            {text.homePendingBadge} <strong className="tabular-nums">{actionableCount}</strong>
          </Button>
        ) : null}
        {heyaEnabled ? (
          <Button
            icon={<RobotOutlined />}
            onClick={() => navigate('/assistant')}
            size="small"
          >
            {text.navHeya}
          </Button>
        ) : null}
      </div>
    ) : undefined

  return (
    <Page
      description={branding.slogan || text.homeDescription}
      extra={quickHeaderPills}
      title={`${text.greeting}, ${displayName(user)}`}
    >
      <div className="home-dynamic-strip">
        <div className="home-onboarding-slot" data-slot="home-onboarding">
          <OnboardingChecklistCard
            enabled={Boolean(session && canAccessPortal && connection?.status === 'online')}
          />
        </div>

        <section aria-label={text.announcements} className="home-announcements-bar">
          {!canReadAnnouncements ? (
            <div className="home-announcements-compact">
              <NotificationOutlined className="home-announcements-icon" />
              <span className="home-announcements-muted">{text.announcementNoAccess}</span>
            </div>
          ) : announcementsQuery.isLoading ? (
            <Skeleton active paragraph={{ rows: 1 }} title={false} />
          ) : announcementsQuery.isError ? (
            <Alert
              action={
                <Button onClick={() => void announcementsQuery.refetch()} size="small">
                  {text.retry}
                </Button>
              }
              description={readableError(announcementsQuery.error, text)}
              showIcon
              title={text.announcementServiceUnavailable}
              type="warning"
            />
          ) : !announcements.length ? (
            <div className="home-announcements-compact">
              <NotificationOutlined className="home-announcements-icon" />
              <span className="home-announcements-muted">{text.noAnnouncements}</span>
            </div>
          ) : (
            <div className="home-announcements-stack">
              {visibleAnnouncements.map((announcement, index) => (
                <article
                  className={`home-announcement-row${announcement.isRead ? '' : ' unread'}`}
                  key={announcement.id}
                >
                  <div className="home-announcement-main">
                    {index === 0 ? (
                      <Tag className="home-announcement-badge">
                        {unreadAnnouncements > 0 ? `${unreadAnnouncements} ${text.unread}` : text.announcements}
                      </Tag>
                    ) : null}
                    {!announcement.isRead ? <i aria-hidden="true" className="announcement-dot" /> : null}
                    <strong className="home-announcement-title">{announcement.title}</strong>
                    {announcement.summary ? (
                      <span className="home-announcement-summary">{announcement.summary}</span>
                    ) : null}
                  </div>
                  <div className="home-announcement-actions">
                    {!announcement.isRead ? (
                      <Button
                        aria-label={`${text.markRead}: ${announcement.title}`}
                        icon={<CheckOutlined />}
                        loading={
                          readMutation.isPending &&
                          readMutation.variables === announcement.id
                        }
                        onClick={() => readMutation.mutate(announcement.id)}
                        size="small"
                        title={text.markRead}
                        type="text"
                      />
                    ) : null}
                    {index === 0 && announcements.length > 1 ? (
                      <Button
                        icon={announcementsExpanded ? <UpOutlined /> : <DownOutlined />}
                        onClick={() => setAnnouncementsExpanded((open) => !open)}
                        size="small"
                        type="text"
                      >
                        {announcementsExpanded
                          ? text.homeAnnouncementsCollapse
                          : `${text.homeAnnouncementsExpand} (${announcements.length})`}
                      </Button>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      <PortalWorkbench basePath="/home" returnLabel={text.home} />
    </Page>
  )
}
