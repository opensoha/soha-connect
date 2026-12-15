import { useState } from 'react'
import { EditOutlined, PictureOutlined } from '@ant-design/icons'
import { Menu } from '@base-ui/react/menu'
import type { PersonalAssistant } from './assistant-api'

export function AssistantAvatar({
  assistant,
  busy = false,
}: {
  assistant?: PersonalAssistant
  busy?: boolean
}) {
  const [failed, setFailed] = useState('')
  const image = assistant?.avatarUrl || '/heya-avatar.svg'
  const source = failed === image ? '/heya-avatar.svg' : image
  const poster = failed === image ? source : assistant?.avatarPosterUrl || source
  return (
    <picture
      className={`app-assistant-avatar ${source === '/heya-avatar.svg' ? 'is-default' : ''} ${busy && assistant?.avatarMotion !== 'off' ? 'is-busy' : ''}`}
    >
      <source media="(prefers-reduced-motion: reduce)" srcSet={poster} />
      <img
        alt=""
        src={assistant?.avatarMotion === 'off' ? poster : source}
        onError={() => setFailed(image)}
      />
    </picture>
  )
}

export function AssistantProfile({
  assistant,
  busy,
  onPrompt,
}: {
  assistant: PersonalAssistant
  busy: boolean
  onPrompt: (kind: 'name' | 'avatar') => void
}) {
  return (
    <div className="app-assistant-profile">
      <div className="app-assistant-profile-picture">
        <AssistantAvatar assistant={assistant} busy={busy} />
        <Menu.Root modal={false}>
          <Menu.Trigger
            aria-label="编辑助手资料"
            className="app-assistant-profile-edit-btn"
            disabled={busy}
            type="button"
          >
            <EditOutlined />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner align="end" side="bottom" sideOffset={6}>
              <Menu.Popup className="app-assistant-add-menu app-assistant-popover soha-glass-chrome">
                <Menu.Item
                  className="app-assistant-menu-item"
                  data-menu-id="avatar"
                  nativeButton
                  onClick={() => onPrompt('avatar')}
                  render={<button type="button" />}
                >
                  <PictureOutlined />
                  <span>更改形象</span>
                </Menu.Item>
                <Menu.Item
                  className="app-assistant-menu-item"
                  data-menu-id="name"
                  nativeButton
                  onClick={() => onPrompt('name')}
                  render={<button type="button" />}
                >
                  <EditOutlined />
                  <span>编辑昵称</span>
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
      <h4 className="app-assistant-profile-name">{assistant.name}</h4>
    </div>
  )
}
