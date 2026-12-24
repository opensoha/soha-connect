import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { invalidateServerRequests, setAccessToken } from '@/api'
import { DEFAULT_SHORTCUTS, sanitizeShortcuts, type ShortcutConfig } from '@/shortcuts'
import type { Bootstrap, ConnectionCheck, HostState, Principal, Session, UserProfile } from '@/types'

export type ThemeMode = 'system' | 'light' | 'dark'
export type LocaleCode = 'zh_CN' | 'en_US'
export type PortalCardSize = 'standard' | 'compact'

export interface VPNRecoveryPlan {
  scope: string
  deviceId: string
  sessionId: string
  profileId: string
  selection: string
  max: number
  cooldown: number
  attempts: number
  nextAt: number
}

interface AppState {
  vpnRecovery: VPNRecoveryPlan | null
  setVPNRecovery: (plan: VPNRecoveryPlan | null) => void
  host: HostState | null
  connection: ConnectionCheck | null
  session: Session | null
  bootstrap: Bootstrap | null
  themeMode: ThemeMode
  locale: LocaleCode
  portalCardSize: PortalCardSize
  shortcuts: ShortcutConfig
  setHost: (host: HostState) => void
  setConnection: (connection: ConnectionCheck) => void
  commitSession: (session: Session, bootstrap?: Bootstrap | null) => void
  setBootstrap: (bootstrap: Bootstrap) => void
  updateProfileSummary: (profile: UserProfile) => void
  clearSession: () => void
  setThemeMode: (themeMode: ThemeMode) => void
  setLocale: (locale: LocaleCode) => void
  setPortalCardSize: (portalCardSize: PortalCardSize) => void
  setShortcuts: (patch: Partial<ShortcutConfig>) => void
  resetShortcuts: () => void
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      host: null,
      connection: null,
      session: null,
      bootstrap: null,
      themeMode: 'system',
      locale: 'zh_CN',
      portalCardSize: 'standard',
      shortcuts: { ...DEFAULT_SHORTCUTS },
      vpnRecovery: null,
      setVPNRecovery: (vpnRecovery) => set({ vpnRecovery }),
      setHost: (host) => {
        const current = get().host
        if (current && current.serverUrl !== host.serverUrl) {
          invalidateServerRequests()
          get().clearSession()
          set({ host, connection: null })
          return
        }
        set({ host })
      },
      setConnection: (connection) => set({ connection }),
      commitSession: (session, bootstrap = null) => {
        const current = get().session
        const changedUser = current && current.user.userId !== session.user.userId
        if (changedUser) invalidateServerRequests()
        setAccessToken(session.accessToken)
        set({ session, bootstrap, ...(changedUser ? { vpnRecovery: null } : {}) })
      },
      setBootstrap: (bootstrap) => set({ bootstrap }),
      updateProfileSummary: (profile) =>
        set((state) => {
          if (!state.session) return state
          const user = patchPrincipal(state.session.user, profile)
          const bootstrap = state.bootstrap
            ? {
                ...state.bootstrap,
                user: patchPrincipal(state.bootstrap.user, profile),
                currentUser: patchPrincipal(state.bootstrap.currentUser, profile),
              }
            : null
          return { session: { ...state.session, user }, bootstrap }
        }),
      clearSession: () => {
        setAccessToken(null)
        set({ session: null, bootstrap: null, vpnRecovery: null })
      },
      setThemeMode: (themeMode) => set({ themeMode }),
      setLocale: (locale) => set({ locale }),
      setPortalCardSize: (portalCardSize) => set({ portalCardSize }),
      setShortcuts: (patch) =>
        set((state) => ({
          shortcuts: sanitizeShortcuts({ ...state.shortcuts, ...patch }),
        })),
      resetShortcuts: () => set({ shortcuts: { ...DEFAULT_SHORTCUTS } }),
    }),
    {
      name: 'soha-app-preferences',
      version: 1,
      partialize: (state) => ({
        themeMode: state.themeMode,
        locale: state.locale,
        portalCardSize: state.portalCardSize,
        shortcuts: state.shortcuts,
      }),
      merge: (persisted, current) => {
        const preferences =
          typeof persisted === 'object' && persisted !== null ? (persisted as Partial<AppState>) : {}
        return {
          ...current,
          themeMode:
            preferences.themeMode === 'light' || preferences.themeMode === 'dark'
              ? preferences.themeMode
              : 'system',
          locale: preferences.locale === 'en_US' ? 'en_US' : 'zh_CN',
          portalCardSize: preferences.portalCardSize === 'compact' ? 'compact' : 'standard',
          shortcuts: sanitizeShortcuts(preferences.shortcuts),
        }
      },
    },
  ),
)

function patchPrincipal(user: Principal, profile: UserProfile): Principal {
  return {
    ...user,
    userName: profile.username,
    email: profile.email,
    displayName: profile.displayName,
    phone: profile.phone,
    avatarUrl: profile.avatarUrl,
  }
}
