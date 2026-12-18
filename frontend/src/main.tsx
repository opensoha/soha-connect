import { StrictMode, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App as AntApp, ConfigProvider } from 'antd'
import enUS from 'antd/locale/en_US'
import zhCN from 'antd/locale/zh_CN'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DesktopApp } from '@/app'
import { useAppStore } from '@/store'
import { applyPalette, buildAntdTheme, DarkModeContext } from '@/theme'
import './styles/tokens.css'
import './styles.css'
import './styles/workspace.css'
import './styles/home.css'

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
  const antdTheme = useMemo(() => buildAntdTheme(dark), [dark])

  useLayoutEffect(() => {
    const rootElement = document.documentElement
    applyPalette(rootElement, dark)
    rootElement.dataset.theme = dark ? 'dark' : 'light'
    rootElement.lang = locale === 'en_US' ? 'en' : 'zh-CN'
    rootElement.style.colorScheme = dark ? 'dark' : 'light'
    if (platform) {
      rootElement.dataset.platform = platform
    } else {
      delete rootElement.dataset.platform
    }
  }, [dark, locale, platform])

  return (
    <ConfigProvider locale={locale === 'en_US' ? enUS : zhCN} theme={antdTheme}>
      <AntApp>
        <QueryClientProvider client={queryClient}>
          <DarkModeContext.Provider value={dark}>
            <DesktopApp />
          </DarkModeContext.Provider>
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
