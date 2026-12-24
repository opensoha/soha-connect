import { useEffect, useRef, useState } from 'react'
import { ConnectIcon } from '@/components/connect-icon'
import { useText } from '@/i18n'
import { eventToAccelerator, formatAccelerator } from '@/shortcuts'

export function ShortcutRecorder({
  ariaLabel,
  value,
  isMac,
  disabled = false,
  onChange,
}: {
  ariaLabel: string
  value: string
  isMac: boolean
  disabled?: boolean
  onChange: (nextAccelerator: string) => void | Promise<void>
}) {
  const text = useText()
  const [recording, setRecording] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const formatted = formatAccelerator(value, isMac)

  useEffect(() => {
    if (!recording) return
    const onPointerDown = (event: PointerEvent) => {
      if (buttonRef.current && !buttonRef.current.contains(event.target as Node)) {
        setRecording(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [recording])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return
    event.preventDefault()
    event.stopPropagation()
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return

    if (event.key === 'Escape') {
      setRecording(false)
      buttonRef.current?.blur()
      return
    }
    if (
      (event.key === 'Backspace' || event.key === 'Delete') &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey
    ) {
      setRecording(false)
      buttonRef.current?.blur()
      void onChange('')
      return
    }
    const next = eventToAccelerator(event.nativeEvent, isMac)
    if (next) {
      setRecording(false)
      buttonRef.current?.blur()
      void onChange(next)
    }
  }

  return (
    <div className="shortcut-recorder-wrap">
      <button
        aria-label={ariaLabel}
        aria-pressed={recording}
        className={`shortcut-recorder${recording ? ' is-recording' : ''}${!formatted ? ' is-empty' : ''}`}
        data-shortcut-recorder={recording ? 'true' : undefined}
        disabled={disabled}
        onBlur={() => setRecording(false)}
        onClick={() => {
          if (disabled) return
          setRecording((prev) => {
            const next = !prev
            if (next) buttonRef.current?.focus()
            return next
          })
        }}
        onKeyDown={handleKeyDown}
        ref={buttonRef}
        type="button"
      >
        {recording ? (
          <span className="shortcut-recorder-prompt">{text.shortcutPressKeys}</span>
        ) : formatted ? (
          <kbd className="shortcut-kbd">{formatted}</kbd>
        ) : (
          <span className="shortcut-recorder-empty">{text.shortcutNotSet}</span>
        )}
      </button>
      {!recording && formatted && !disabled ? (
        <button
          aria-label={text.shortcutClear}
          className="shortcut-clear-btn"
          onClick={() => void onChange('')}
          title={text.shortcutClear}
          type="button"
        >
          <ConnectIcon name="x" />
        </button>
      ) : null}
    </div>
  )
}
