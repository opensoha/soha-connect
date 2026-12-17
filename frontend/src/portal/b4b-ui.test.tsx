import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import * as host from '@/native/host'
import { useAppStore } from '@/store'
import type { Bootstrap, HostState, Session } from '@/types'
import { AccountSecuritySection } from './account-security-section'
import { mfaApi } from './mfa-api'

vi.mock('@/native/host', async () => {
  const actual = await vi.importActual<typeof import('@/native/host')>('@/native/host')
  return {
    ...actual,
    openBrowserURL: vi.fn().mockResolvedValue(undefined),
  }
})

const testHost: HostState = {
  serverUrl: 'https://soha.example.com',
  configurationSource: 'saved',
  managedByEnvironment: false,
  app: {
    name: 'Soha Connect',
    version: '0.2.0',
    platform: 'darwin',
    arch: 'arm64',
    logDirectory: '/tmp/soha-logs',
    updateSupported: false,
  },
}

const testSession: Session = {
  accessToken: 'tok-b4b',
  user: {
    userId: 'u-owner',
    userName: 'lin',
    displayName: 'Lin Chen',
    email: 'lin@example.com',
    roles: [],
    teams: [],
    projects: [],
    tags: [],
  },
}

const testBootstrap: Bootstrap = {
  user: testSession.user,
  currentUser: testSession.user,
  permissionSnapshot: {
    permissionKeys: ['identity.portal.view'],
  },
  branding: {},
}

let container: HTMLDivElement
let root: Root | null = null

function renderTree(element: React.ReactNode, initialEntries = ['/']) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <AntdApp>
          <MemoryRouter initialEntries={initialEntries}>{element}</MemoryRouter>
        </AntdApp>
      </QueryClientProvider>,
    )
  })
}

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
  }
  useAppStore.setState({
    host: testHost,
    session: testSession,
    bootstrap: testBootstrap,
    locale: 'zh_CN',
    themeMode: 'light',
    portalCardSize: 'standard',
  })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  container?.remove()
  vi.restoreAllMocks()
})

describe('desktop account security', () => {
  it('renders Account Security MFA: enrolls TOTP, shows one-time recovery codes, opens Passkey browser fallback, and degrades cleanly on 404', async () => {
    vi.spyOn(mfaApi, 'listCredentials').mockResolvedValue([
      {
        id: 'cred-1',
        type: 'totp',
        displayName: 'Authenticator App',
        createdAt: '2026-12-01T08:00:00Z',
      },
    ])
    vi.spyOn(mfaApi, 'beginTOTPEnrollment').mockResolvedValue({
      challengeId: 'ch-1',
      type: 'totp_enrollment',
      provisioningUri: 'otpauth://totp/Soha:lin?secret=JBSWY3DPEHPK3PXP&issuer=Soha',
      expiresAt: '2026-12-11T10:00:00Z',
    })
    const verifySpy = vi.spyOn(mfaApi, 'verifyChallenge').mockResolvedValue({ verified: true })
    vi.spyOn(mfaApi, 'regenerateRecoveryCodes').mockResolvedValue({
      codes: ['ABCD-1234', 'EFGH-5678'],
    })

    renderTree(<AccountSecuritySection />)
    await vi.waitFor(() => expect(container.textContent).toContain('已开启多因素认证'))
    expect(container.textContent).toContain('Authenticator App')

    // Passkey browser fallback
    const passkeyBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('在浏览器管理 Passkey'),
    ) as HTMLButtonElement
    await act(async () => passkeyBtn.click())
    expect(host.openBrowserURL).toHaveBeenCalledWith('https://soha.example.com/portal/security')

    // Begin TOTP enroll & verify 6-digit code
    const enrollBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('绑定认证器'),
    ) as HTMLButtonElement
    await act(async () => enrollBtn.click())
    await vi.waitFor(() => expect(document.body.textContent).toContain('JBSWY3DPEHPK3PXP'))

    const codeInput = document.querySelector<HTMLInputElement>(
      'input[aria-label="输入 6 位验证码"]',
    )!
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    await act(async () => {
      setter?.call(codeInput, '123456')
      codeInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const verifyBtn = Array.from(document.querySelectorAll('.ant-modal button')).find((b) =>
      b.textContent?.includes('验证并完成绑定'),
    ) as HTMLButtonElement
    await act(async () => verifyBtn.click())
    await vi.waitFor(() => expect(verifySpy).toHaveBeenCalledWith('ch-1', '123456'))

    // Generate one-time recovery codes
    const recoveryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('生成新的恢复码'),
    ) as HTMLButtonElement
    await act(async () => recoveryBtn.click())
    await vi.waitFor(() => expect(document.body.textContent).toContain('ABCD-1234'))
    expect(document.body.textContent).toContain('EFGH-5678')
  })

  it('degrades Account Security cleanly when server does not expose MFA endpoints (404)', async () => {
    vi.spyOn(mfaApi, 'listCredentials').mockRejectedValue(
      new ApiError(404, 'not_found', 'Not found'),
    )
    renderTree(<AccountSecuritySection />)
    await vi.waitFor(() => expect(container.textContent).toContain('该功能暂不可用'))
  })
})
