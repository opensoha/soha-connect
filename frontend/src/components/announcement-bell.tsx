import { useMemo, useState } from 'react'
import { Alert, Badge, Button, Modal, Popover, Skeleton, Space, Tabs, Tag, Tooltip, Typography } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getAnnouncementInbox, markAnnouncementRead } from '@/api'
import { ConnectIcon } from '@/components/connect-icon'
import { MarkdownContent, markdownToPlainText } from '@/components/markdown-content'
import { useText } from '@/i18n'
import { openBrowserURL } from '@/native/host'
import { readableError } from '@/pages'
import { useAppStore } from '@/store'
import type { Announcement } from '@/types'

const { Paragraph, Text, Title } = Typography

function formatAnnouncementTime(value?: string | null): string {
  if (!value) return ''
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleString()
}

export function AnnouncementBell({
  placement = 'rightBottom',
  className,
}: {
  placement?: 'rightBottom' | 'bottomRight'
  className?: string
} = {}) {
  const text = useText()
  const queryClient = useQueryClient()
  const connection = useAppStore((state) => state.connection)
  const bootstrap = useAppStore((state) => state.bootstrap)
  const [open, setOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const permissions = bootstrap?.permissionSnapshot.permissionKeys || []
  const canReadAnnouncements =
    permissions.includes('system.announcements.view') || permissions.includes('identity.portal.view')

  const announcementsQuery = useQuery({
    queryKey: ['announcements', 'inbox'],
    queryFn: () => getAnnouncementInbox(10),
    enabled: canReadAnnouncements && connection?.status === 'online',
  })

  const readMutation = useMutation({
    mutationFn: markAnnouncementRead,
    onSuccess: async (_data, id) => {
      await queryClient.invalidateQueries({ queryKey: ['announcements', 'inbox'] })
      setSelectedId((current) => (current === id ? null : current))
    },
  })

  const items = announcementsQuery.data?.items ?? []
  const unreadCount = announcementsQuery.data?.unreadCount ?? 0
  const unreadItems = useMemo(() => items.filter((item) => !item.isRead), [items])
  const selectedItem = items.find((item) => item.id === selectedId) ?? null

  const renderLevelTag = (level: string) => {
    const normalized = String(level || '').toLowerCase()
    if (normalized === 'critical') return <Tag color="red">{text.announcementLevelCritical}</Tag>
    if (normalized === 'warning') return <Tag color="gold">{text.announcementLevelWarning}</Tag>
    return <Tag color="blue">{text.announcementLevelInfo}</Tag>
  }

  const renderList = (list: Announcement[]) => {
    if (!list.length) {
      return (
        <div className="announcement-popover-empty">
          <Text type="secondary">{text.noAnnouncements}</Text>
        </div>
      )
    }
    return (
      <div className="announcement-popover-list" role="list">
        {list.map((item) => (
          <article className={`announcement-popover-item${item.isRead ? '' : ' is-unread'}`} key={item.id} role="listitem">
            <div className="announcement-popover-item__body">
              <div className="announcement-popover-item__head">
                <button
                  className="announcement-popover-title"
                  onClick={() => {
                    setSelectedId(item.id)
                    setOpen(false)
                  }}
                  type="button"
                >
                  {item.title}
                </button>
                {renderLevelTag(item.level)}
              </div>
              {item.summary ? (
                <Paragraph className="announcement-popover-summary" ellipsis={{ rows: 2 }}>
                  {markdownToPlainText(item.summary)}
                </Paragraph>
              ) : null}
              {item.publishedAt ? (
                <Text className="announcement-popover-time" type="secondary">
                  {formatAnnouncementTime(item.publishedAt)}
                </Text>
              ) : null}
            </div>
            <div className="announcement-popover-item__actions">
              <Button
                onClick={() => {
                  setSelectedId(item.id)
                  setOpen(false)
                }}
                size="small"
                type="link"
              >
                {text.announcementView}
              </Button>
              {item.isRead ? (
                <Text type="secondary">{text.announcementRead}</Text>
              ) : (
                <Button
                  aria-label={`${text.markRead}: ${item.title}`}
                  loading={readMutation.isPending && readMutation.variables === item.id}
                  onClick={() => readMutation.mutate(item.id)}
                  size="small"
                  type="link"
                >
                  {text.markRead}
                </Button>
              )}
            </div>
          </article>
        ))}
      </div>
    )
  }

  const triggerLabel =
    unreadCount > 0
      ? `${text.announcementCenter} (${unreadCount} ${text.unread})`
      : text.announcementCenter

  const popoverContent = (
    <div className="announcement-popover">
      <div className="announcement-popover-header">
        <Title level={5} style={{ margin: 0 }}>
          {text.announcementCenter}
        </Title>
        {canReadAnnouncements ? (
          <Text type="secondary">
            {unreadCount} {text.unread}
          </Text>
        ) : null}
      </div>
      {!canReadAnnouncements ? (
        <div className="announcement-popover-empty">
          <Text type="secondary">{text.announcementNoAccess}</Text>
        </div>
      ) : announcementsQuery.isLoading ? (
        <Skeleton active paragraph={{ rows: 2 }} title={false} />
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
      ) : (
        <Tabs
          defaultActiveKey={unreadCount > 0 ? 'unread' : 'all'}
          items={[
            {
              key: 'unread',
              label: `${text.unread} (${unreadCount})`,
              children: renderList(unreadItems),
            },
            {
              key: 'all',
              label: `${text.announcementAll} (${items.length})`,
              children: renderList(items),
            },
          ]}
          size="small"
        />
      )}
    </div>
  )

  const button = (
    <button
      aria-label={triggerLabel}
      className={className ?? 'rail-bell-btn'}
      title={triggerLabel}
      type="button"
    >
      <Badge count={unreadCount} overflowCount={99} size="small">
        <ConnectIcon name="bell" />
      </Badge>
    </button>
  )

  return (
    <>
      <Popover
        content={popoverContent}
        onOpenChange={setOpen}
        open={open}
        placement={placement}
        trigger="click"
      >
        {open ? (
          button
        ) : (
          <Tooltip placement={placement === 'rightBottom' ? 'right' : 'bottom'} title={triggerLabel}>
            {button}
          </Tooltip>
        )}
      </Popover>

      <Modal
        footer={
          selectedItem ? (
            <Space>
              {!selectedItem.isRead ? (
                <Button
                  loading={readMutation.isPending && readMutation.variables === selectedItem.id}
                  onClick={() => readMutation.mutate(selectedItem.id)}
                  type="primary"
                >
                  {text.markRead}
                </Button>
              ) : null}
              <Button onClick={() => setSelectedId(null)}>{text.announcementClose}</Button>
            </Space>
          ) : null
        }
        onCancel={() => setSelectedId(null)}
        open={Boolean(selectedItem)}
        title={
          selectedItem ? (
            <Space size={8} wrap>
              <span>{selectedItem.title}</span>
              {renderLevelTag(selectedItem.level)}
            </Space>
          ) : null
        }
        width={560}
      >
        {selectedItem ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <MarkdownContent
              content={selectedItem.summary}
              onOpenUrl={(url) => void openBrowserURL(url).catch(() => undefined)}
            />
            {selectedItem.publishedAt ? (
              <Text type="secondary">{formatAnnouncementTime(selectedItem.publishedAt)}</Text>
            ) : null}
          </Space>
        ) : null}
      </Modal>
    </>
  )
}
