import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntApp } from 'antd'
import { describe, expect, it, vi } from 'vitest'
import * as api from '@/api'
import { DesktopApp } from '@/app'
import * as host from '@/native/host'
import { useAppStore } from '@/store'
import type { HostState, Session } from '@/types'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  registerEndpointDevice: vi.fn(),
}))

vi.mock('@/native/host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/native/host')>()),
  endpointOnboarding: vi.fn(),
  getNetworkStatus: vi.fn(),
  updateHostTrayState: vi.fn(),
}))

const session: Session = {
  accessToken: 'mobile-test',
  user: {
    userId: 'mobile-user',
    userName: 'employee',
    displayName: 'Employee',
    email: 'employee@example.com',
    roles: [],
    teams: [],
    projects: [],
    tags: [],
  },
}

describe('mobile app capabilities', () => {
  it.each(['ios', 'android'])('keeps desktop network routes and native operations out of %s', async (platform) => {
    vi.clearAllMocks()
    const previous = useAppStore.getState()
    const serverUrl = 'https://soha.example.com'
    const appHost: HostState = {
      app: {
        name: 'Soha Connect',
        version: '0.2.0',
        platform,
        arch: 'arm64',
        deviceId: 'mobile-device',
        logDirectory: '',
        updateSupported: false,
      },
      serverUrl,
      managedByEnvironment: false,
      configurationSource: 'saved',
    }
    useAppStore.setState({
      host: appHost,
      session,
      connection: { status: 'online', serverUrl },
      bootstrap: {
        user: session.user,
        currentUser: session.user,
        permissionSnapshot: { permissionKeys: [] },
        branding: {},
      },
      locale: 'en_US',
    })
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    const query = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    try {
      await act(async () => {
        root.render(
          <AntApp>
            <QueryClientProvider client={query}>
              <DesktopApp initialEntries={['/vpn']} />
            </QueryClientProvider>
          </AntApp>,
        )
      })
      const links = Array.from(container.querySelectorAll('.mobile-navigation a'))
      expect(links.map((link) => link.getAttribute('href'))).toEqual(['/home', '/profile', '/settings'])
      expect(links[0].getAttribute('aria-current')).toBe('page')
      expect(container.querySelector('.desktop-shell')).toBeNull()
      await act(async () => (links[2] as HTMLAnchorElement).click())
      expect(container.textContent).toContain('Server connection details')
      expect(container.textContent).toContain('Change server')
      expect(api.registerEndpointDevice).not.toHaveBeenCalled()
      expect(host.endpointOnboarding).not.toHaveBeenCalled()
      expect(host.getNetworkStatus).not.toHaveBeenCalled()
      expect(host.updateHostTrayState).not.toHaveBeenCalled()
    } finally {
      await act(async () => root.unmount())
      query.clear()
      container.remove()
      useAppStore.setState(previous)
    }
  })
})
