import { useSyncExternalStore } from 'react'

export interface NotificationPreferences {
  enabled: boolean
  approvals: boolean
  meshInquiries: boolean
  delegations: boolean
}

const STORAGE_KEY = 'soha-app-notification-preferences'

const DEFAULT_PREFERENCES: NotificationPreferences = {
  enabled: true,
  approvals: true,
  meshInquiries: true,
  delegations: true,
}

let cachedRaw: string | null = null
let cachedValue: NotificationPreferences = DEFAULT_PREFERENCES
const listeners = new Set<() => void>()

function readPreferences(): NotificationPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === cachedRaw) return cachedValue
    cachedRaw = raw
    if (!raw) {
      cachedValue = DEFAULT_PREFERENCES
      return cachedValue
    }
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>
    cachedValue = {
      enabled: parsed.enabled !== false,
      approvals: parsed.approvals !== false,
      meshInquiries: parsed.meshInquiries !== false,
      delegations: parsed.delegations !== false,
    }
    return cachedValue
  } catch {
    return DEFAULT_PREFERENCES
  }
}

export function updateNotificationPreferences(patch: Partial<NotificationPreferences>) {
  const next: NotificationPreferences = {
    ...readPreferences(),
    ...patch,
  }
  const serialized = JSON.stringify(next)
  cachedRaw = serialized
  cachedValue = next
  try {
    localStorage.setItem(STORAGE_KEY, serialized)
  } catch {
    // Ignore storage quota / private mode failures.
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useNotificationPreferences(): NotificationPreferences {
  return useSyncExternalStore(subscribe, readPreferences, () => DEFAULT_PREFERENCES)
}
