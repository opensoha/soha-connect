import { useState } from 'react'
import {
  CheckOutlined,
  DownOutlined,
  NotificationOutlined,
  UpOutlined,
} from '@ant-design/icons'
import { Alert, Button, Skeleton, Tag } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getAnnouncementInbox,
  markAnnouncementRead,
} from '@/api'
import { useText } from '@/i18n'
import { Page, readableError } from '@/pages'
import { PortalWorkbench } from '@/portal-pages'
import { useAppStore } from '@/store'

export function HomePage() {
  const text = useText()
  const queryClient = useQueryClient()
  const [announcementsExpanded, setAnnouncementsExpanded] = useState(false)
  const connection = useAppStore((state) => state.connection)
  const bootstrap = useAppStore((state) => state.bootstrap)
  const permissions = bootstrap?.permissionSnapshot.permissionKeys || []
  const canReadAnnouncements =
    permissions.includes('system.announcements.view') || permissions.includes('identity.portal.view')

  const announcementsQuery = useQuery({
    queryKey: ['announcements', 'inbox'],
    queryFn: () => getAnnouncementInbox(5),
    enabled: canReadAnnouncements && connection?.status === 'online',
  })
  const readMutation = useMutation({
    mutationFn: markAnnouncementRead,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['announcements', 'inbox'] }),
  })

  const announcements = announcementsQuery.data?.items ?? []
  const unreadAnnouncements = announcementsQuery.data?.unreadCount ?? 0
  const visibleAnnouncements = announcementsExpanded ? announcements : announcements.slice(0, 1)

  return (
    <Page hideHeader title={text.home}>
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
                  <div className="home-announcement-copy">
                    <strong className="home-announcement-title">{announcement.title}</strong>
                    {announcement.summary ? (
                      <span className="home-announcement-summary">{announcement.summary}</span>
                    ) : null}
                  </div>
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
                      aria-expanded={announcementsExpanded}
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

      <PortalWorkbench />
    </Page>
  )
}
