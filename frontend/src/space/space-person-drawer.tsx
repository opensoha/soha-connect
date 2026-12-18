import { CloseOutlined, UserOutlined } from '@ant-design/icons'
import { Avatar, Button, Drawer, Tag } from 'antd'
import { useSpaceText } from '@/i18n/space-i18n'
import { useAppStore } from '@/store'
import type { SpaceMapPerson, SpaceMapPlacement } from './space-api'

export interface SpacePersonSelection {
  floorName?: string
  seat: SpaceMapPlacement
  person?: SpaceMapPerson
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

function SpacePersonDetails({
  selection,
  onClose,
}: {
  selection: SpacePersonSelection
  onClose: () => void
}) {
  const spaceText = useSpaceText()
  const serverURL = useAppStore((state) => state.host?.serverUrl)

  const displayName = selection.person?.displayName || selection.seat.label || selection.person?.userId || ''
  const activity = selection.person?.activity ?? 'unknown'
  const activityCopy =
    activity === 'active'
      ? spaceText.activityActive
      : activity === 'inactive'
        ? spaceText.activityInactive
        : spaceText.activityUnknown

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
              <Tag>{selection.seat.label}</Tag>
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

      {selection.person ? (
        <div className={`space-activity-badge${activity === 'active' ? ' is-active' : ''}`}>
          <span
            className={`space-legend-dot ${activity === 'active' ? 'active' : 'inactive'}`}
          />
          <span>{activityCopy}</span>
        </div>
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
        <SpacePersonDetails onClose={onClose} selection={selection} />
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
      <SpacePersonDetails onClose={onClose} selection={selection} />
    </Drawer>
  )
}
