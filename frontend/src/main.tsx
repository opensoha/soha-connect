import { StrictMode, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App as AntApp, ConfigProvider } from 'antd'
import enUS from 'antd/locale/en_US'
import zhCN from 'antd/locale/zh_CN'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DesktopApp } from '@/app'
import { useAppStore } from '@/store'
import { buildAntdTheme } from '@/theme'
import './styles/tokens.css'
import './styles.css'
import './styles/workspace.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false },
    mutations: { retry: false },
  },
})

function Providers() {
  const themeMode = useAppStore((state) => state.themeMode)
  const locale = useAppStore((state) => state.locale)
  const platform = useAppStore((state) => state.host?.app.platform ?? '')
  const systemDark = useSystemDarkMode()
  const dark = themeMode === 'dark' || (themeMode === 'system' && systemDark)
  const isCompanion = window.location.pathname === '/companion'
  const antdTheme = useMemo(() => buildAntdTheme(dark), [dark])

  useEffect(() => {
    const rootElement = document.documentElement
    rootElement.dataset.theme = dark ? 'dark' : 'light'
    rootElement.lang = locale === 'en_US' ? 'en' : 'zh-CN'
    rootElement.style.colorScheme = dark ? 'dark' : 'light'
    if (platform) {
      rootElement.dataset.platform = platform
    } else {
      delete rootElement.dataset.platform
    }
    if (isCompanion) {
      rootElement.dataset.surface = 'companion'
    } else {
      delete rootElement.dataset.surface
    }
  }, [dark, isCompanion, locale, platform])

  return (
    <ConfigProvider locale={locale === 'en_US' ? enUS : zhCN} theme={antdTheme}>
      <AntApp>
        <QueryClientProvider client={queryClient}>
          <DesktopApp initialEntries={isCompanion ? ['/companion'] : undefined} />
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>
  )
}

function useSystemDarkMode(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const update = (event: MediaQueryListEvent) => setDark(event.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return dark
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
createRoot(root).render(
  <StrictMode>
    <Providers />
  </StrictMode>,
)
