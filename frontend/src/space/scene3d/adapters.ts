import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'

export type LocaleCode = 'zh_CN' | 'en_US'

export function localeText(localeCode: LocaleCode | string, zh: string, en: string): string {
  return localeCode === 'en_US' ? en : zh
}

export function useI18n(): { localeCode: LocaleCode } {
  const locale = useAppStore((state) => state.locale)
  return { localeCode: locale === 'en_US' ? 'en_US' : 'zh_CN' }
}

export function useDocumentHidden(): boolean {
  const [hidden, setHidden] = useState(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  )

  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const handleVisibility = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [])

  return hidden
}

export function usePreferencesStore<T>(
  selector: (state: {
    themeMode: string
    accentColor: string
    lightCanvasColor: string
    darkCanvasColor: string
  }) => T,
): T {
  const themeMode = useAppStore((state) => state.themeMode)
  return selector({
    themeMode,
    accentColor: '',
    lightCanvasColor: '',
    darkCanvasColor: '',
  })
}
