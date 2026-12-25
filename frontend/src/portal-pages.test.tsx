/** @vitest-environment jsdom */

import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { App as AntApp } from 'antd'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PortalApplicationPage } from '@/portal-pages'
import {
  getPortalApplication,
  getPortalBootstrap,
  launchPortalApplication,
  setPortalFavorite,
} from '@/api'
import { useAppStore } from '@/store'

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    ApiError: class ApiError extends Error {
      constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly requestId?: string,
      ) {
        super(message)
      }
    },
    getPortalApplication: vi.fn(),
    getPortalBootstrap: vi.fn(),
    launchPortalApplication: vi.fn(),
    setPortalFavorite: vi.fn(),
  }
})

vi.mock('@/native/host', () => ({ setHostAuthRetry: vi.fn(), openBrowserURL: vi.fn() }))

const application = {
  id: 'app-1',
  slug: 'workspace-slug',
  name: 'Soha Console',
  description: 'Operations console',
  category: 'console',
  tags: ['console', 'recommended'],
  providerType: 'proxy' as const,
  status: 'enabled' as const,
  favorite: false,
  metadata: { tenant: 'default' },
  lastLaunchedAt: '2026-08-31T00:59:00Z',
  createdAt: '2026-08-31T01:00:00Z',
  updatedAt: '2026-08-31T01:00:00Z',
}
const favoriteApplication = {
  ...application,
  id: 'app-2',
  slug: 'favorite-console',
  name: 'Favorite Console',
  favorite: true,
}
const bootstrap = {
  principal: {
    userId: 'user-1',
    userName: 'OpenSoha',
    email: 'opensoha@soha.local',
    roles: [],
    teams: [],
    projects: [],
    tags: [],
  },
  applications: [application, favoriteApplication],
  favorites: [favoriteApplication],
  recent: [],
  categories: ['console', 'oidc'],
  security: {
    principal: {
      userId: 'user-1',
      userName: 'OpenSoha',
      email: 'opensoha@soha.local',
      roles: [],
      teams: [],
      projects: [],
      tags: [],
    },
    mfaEnabled: false,
    linkedSources: [],
    activeSession: 1,
  },
}

const roots: Root[] = []

async function renderPortal(path = '/portal/applications/app-1') {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => {
    root.render(
      <AntApp>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route
                path="/portal/applications/:applicationId"
                element={<PortalApplicationPage />}
              />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </AntApp>,
    )
  })
  return container
}

async function waitForText(container: HTMLElement, value: string) {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(container.textContent).toContain(value)
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getPortalBootstrap).mockResolvedValue(bootstrap)
  vi.mocked(getPortalApplication).mockResolvedValue(application)
  vi.mocked(setPortalFavorite).mockResolvedValue({ ...application, favorite: true })
  vi.mocked(launchPortalApplication).mockResolvedValue({
    application,
    launchUrl: '/auth/browser-handoff/handoff-1',
    providerType: 'link',
    decision: 'allow',
    handoffExpiresAt: '2026-08-31T01:01:00Z',
  })
  useAppStore.setState({
    bootstrap: null,
    host: {
      serverUrl: 'https://soha.example.com',
      configurationSource: 'saved',
      managedByEnvironment: false,
      app: {
        name: 'Soha',
        version: 'test',
        platform: 'darwin',
        arch: 'arm64',
        logDirectory: '/tmp/logs',
        updateSupported: false,
      },
    },
    locale: 'zh_CN',
  })
})

afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) root.unmount()
  })
  document.body.innerHTML = ''
})

describe('desktop provider portal', () => {
  it('loads application detail from the protected detail operation', async () => {
    const container = await renderPortal('/portal/applications/app-1')
    await waitForText(container, 'Operations console')

    expect(getPortalApplication).toHaveBeenCalledWith('app-1')
    expect(container.textContent).toContain('recommended')
    expect(container.textContent).toContain('proxy')
    expect(container.textContent).toContain('2026-08-31T00:59:00Z')
    expect(container.textContent).toContain('default')
  })
})
