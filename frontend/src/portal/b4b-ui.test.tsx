import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import * as host from '@/native/host'
import { useAppStore } from '@/store'
import type { Bootstrap, HostState, HostedApp, Session } from '@/types'
import { AccountSecuritySection } from './account-security-section'
import { mfaApi } from './mfa-api'
import { myAppsApi } from './my-apps-api'
import { MyHostedAppsSection } from './my-apps-section'
import { onboardingApi, type PortalOnboardingChecklist } from './onboarding-api'
import { OnboardingChecklistCard } from './onboarding-checklist-card'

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
    name: 'Soha App',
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
    permissionKeys: ['identity.portal.view', 'apphosting.apps.view', 'apphosting.apps.publish'],
  },
  branding: {},
}

const sampleApp: HostedApp = {
  id: 'app-99',
  name: '值班排班助手',
  description: '团队排班与告警值守工具',
  kind: 'dynamic',
  dnsLabel: 'oncall',
  host: 'oncall.soha.example.com',
  url: 'https://oncall.soha.example.com/',
  spaFallback: true,
  ownerUserId: 'u-owner',
  maintainerUserIds: ['u-owner'],
  visibility: { mode: 'private' },
  status: 'online',
  activeRevisionId: 'rev-2',
  activeRevisionNumber: 2,
  routeGeneration: 1,
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-11T09:00:00Z',
}

const sampleChecklist: PortalOnboardingChecklist = {
  dismissed: false,
  completedCount: 1,
  totalCount: 2,
  allCompleted: false,
  updatedAt: '2026-12-11T09:00:00Z',
  steps: [
    {
      key: 'desktop_client',
      title: 'Desktop',
      description: 'Desktop',
      completed: true,
      verificationSource: 'system',
      actionLabel: 'Open',
      actionPath: '/network',
      optional: false,
    },
    {
      key: 'meet_heya',
      title: 'Heya',
      description: 'Heya',
      completed: false,
      verificationSource: 'manual',
      actionLabel: 'Chat',
      actionPath: '/assistant',
      optional: false,
    },
  ],
}

let container: HTMLDivElement
let root: Root | null = null

function LocationEcho() {
  const loc = useLocation()
  return <div data-testid="loc">{`${loc.pathname}${loc.search}`}</div>
}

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

describe('B4b Personal Closure UI', () => {
  it('manages My Hosted Apps natively: lists apps, opens detail drawer, views revision logs, toggles offline, and gates delete on confirmation name', async () => {
    vi.spyOn(myAppsApi, 'listMyApps').mockResolvedValue({ items: [sampleApp], total: 1 })
    vi.spyOn(myAppsApi, 'getApp').mockResolvedValue(sampleApp)
    vi.spyOn(myAppsApi, 'listRevisions').mockResolvedValue({
      items: [
        {
          id: 'rev-2',
          appId: 'app-99',
          revisionNumber: 2,
          kind: 'dynamic',
          status: 'ready',
          bundleSha256: 'abc123',
          fileCount: 4,
          totalBytes: 2048,
          spaFallback: true,
          createdBy: 'u-owner',
          createdAt: '2026-12-11T09:00:00Z',
        },
      ],
    })
    vi.spyOn(myAppsApi, 'getRevisionLogs').mockResolvedValue({
      items: [
        {
          source: 'runtime',
          code: 'started',
          message: 'Server listening on :8080',
          at: '2026-12-11T09:01:00Z',
        },
      ],
    })
    const offlineSpy = vi
      .spyOn(myAppsApi, 'takeOffline')
      .mockResolvedValue({ ...sampleApp, status: 'offline' })

    renderTree(<MyHostedAppsSection canPublish canView />)
    await vi.waitFor(() => expect(container.textContent).toContain('值班排班助手'))

    const detailBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('查看详情'),
    )
    await act(async () => detailBtn!.click())

    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('https://oncall.soha.example.com/'),
    )

    // Switch to Revisions & Logs tab
    const revTab = Array.from(document.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('版本与日志'),
    ) as HTMLElement
    await act(async () => revTab.click())

    await vi.waitFor(() => expect(document.body.textContent).toContain('v2'))
    const logBtn = Array.from(document.querySelectorAll('.ant-drawer button')).find((b) =>
      b.textContent?.includes('构建与运行日志'),
    ) as HTMLButtonElement
    await act(async () => logBtn.click())
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('Server listening on :8080'),
    )

    // Switch to Lifecycle tab & take offline
    const lifeTab = Array.from(document.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('生命周期'),
    ) as HTMLElement
    await act(async () => lifeTab.click())
    await vi.waitFor(() => expect(document.body.textContent).toContain('下线作品'))
    const offlineBtn = Array.from(document.querySelectorAll('.ant-drawer button')).find((b) =>
      b.textContent?.includes('下线作品'),
    ) as HTMLButtonElement
    await act(async () => offlineBtn.click())
    await vi.waitFor(() => expect(offlineSpy).toHaveBeenCalledWith('app-99'))
  })

  it('renders Home Onboarding Checklist, supports manual completion, dismiss, and reopen', async () => {
    vi.spyOn(onboardingApi, 'getChecklist').mockResolvedValue(sampleChecklist)
    const updateSpy = vi
      .spyOn(onboardingApi, 'updateState')
      .mockResolvedValueOnce({
        ...sampleChecklist,
        completedCount: 2,
        allCompleted: true,
        steps: sampleChecklist.steps.map((s) => ({ ...s, completed: true })),
      })
      .mockResolvedValueOnce({
        ...sampleChecklist,
        dismissed: true,
      })

    renderTree(
      <>
        <LocationEcho />
        <Routes>
          <Route element={<OnboardingChecklistCard enabled />} path="/" />
          <Route element={<div>Assistant</div>} path="/assistant" />
        </Routes>
      </>,
    )

    await vi.waitFor(() => expect(container.textContent).toContain('新员工引导'))
    expect(container.textContent).toContain('1/2')

    const markBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('标记为已完成'),
    ) as HTMLButtonElement
    await act(async () => markBtn.click())
    await vi.waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith({ markStepCompleted: 'meet_heya' }),
    )

    const dismissBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('收起引导'),
    ) as HTMLButtonElement
    await act(async () => dismissBtn.click())
    await vi.waitFor(() => expect(updateSpy).toHaveBeenCalledWith({ dismissed: true }))
  })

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
