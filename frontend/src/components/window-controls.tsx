import { useEffect, useState } from 'react'
import {
  BorderOutlined,
  CloseOutlined,
  LineOutlined,
  SwitcherOutlined,
} from '@ant-design/icons'
import { useText } from '@/i18n'
import {
  closeMainWindow,
  getWindowState,
  minimizeMainWindow,
  toggleMaximizeMainWindow,
} from '@/native/host'
import { useAppStore } from '@/store'

export function WindowControls({
  variant = 'header',
}: {
  variant?: 'header' | 'auth'
}) {
  const text = useText()
  const hostPlatform = useAppStore((state) => state.host?.app.platform)
  const [detectedPlatform, setDetectedPlatform] = useState<'windows' | 'linux' | null>(null)
  const [maximized, setMaximized] = useState(false)

  const resolvedPlatform =
    hostPlatform === 'windows' || hostPlatform === 'linux'
      ? hostPlatform
      : hostPlatform === 'darwin'
        ? null
        : detectedPlatform
  const isCustom = resolvedPlatform === 'windows' || resolvedPlatform === 'linux'

  useEffect(() => {
    if (hostPlatform === 'darwin') return undefined
    let active = true
    void Promise.resolve(getWindowState())
      .then((state) => {
        if (!active || !state) return
        setMaximized(Boolean(state.maximized))
        if (
          state.customControls &&
          (state.platform === 'windows' || state.platform === 'linux')
        ) {
          setDetectedPlatform(state.platform)
        }
      })
      .catch(() => undefined)

    const onWindowState = (event: Event) => {
      const detail = (event as CustomEvent<{ maximized?: boolean }>).detail
      if (typeof detail?.maximized === 'boolean') {
        setMaximized(detail.maximized)
      }
    }
    window.addEventListener('soha-window-state', onWindowState)
    return () => {
      active = false
      window.removeEventListener('soha-window-state', onWindowState)
    }
  }, [hostPlatform])

  if (!isCustom || !resolvedPlatform) return null

  const handleMinimize = () => {
    void Promise.resolve(minimizeMainWindow()).catch(() => undefined)
  }

  const handleToggleMaximize = () => {
    void Promise.resolve(toggleMaximizeMainWindow())
      .then((result) => {
        if (typeof result?.maximized === 'boolean') {
          setMaximized(result.maximized)
        } else {
          setMaximized((prev) => !prev)
        }
      })
      .catch(() => undefined)
  }

  const handleClose = () => {
    void Promise.resolve(closeMainWindow()).catch(() => undefined)
  }

  return (
    <div
      aria-label={text.windowControlsLabel}
      className={`window-controls window-controls-${resolvedPlatform} window-controls-${variant}`}
      role="group"
    >
      <button
        aria-label={text.windowMinimize}
        className="window-control-btn"
        onClick={handleMinimize}
        title={text.windowMinimize}
        type="button"
      >
        <LineOutlined />
      </button>
      <button
        aria-label={maximized ? text.windowRestore : text.windowMaximize}
        className="window-control-btn"
        onClick={handleToggleMaximize}
        title={maximized ? text.windowRestore : text.windowMaximize}
        type="button"
      >
        {maximized ? <SwitcherOutlined /> : <BorderOutlined />}
      </button>
      <button
        aria-label={text.windowClose}
        className="window-control-btn window-control-close"
        onClick={handleClose}
        title={text.windowClose}
        type="button"
      >
        <CloseOutlined />
      </button>
    </div>
  )
}

export function WindowDragStrip({ className = 'auth-drag-strip' }: { className?: string }) {
  const hostPlatform = useAppStore((state) => state.host?.app.platform)
  const allowDoubleClickMaximize = hostPlatform !== 'darwin'
  return (
    <div
      className={className}
      onDoubleClick={(event) => {
        if (!allowDoubleClickMaximize) return
        const target = event.target as HTMLElement | null
        if (target?.closest('button, a, input, select, .window-controls')) return
        void Promise.resolve(toggleMaximizeMainWindow()).catch(() => undefined)
      }}
    >
      <WindowControls variant="auth" />
    </div>
  )
}
