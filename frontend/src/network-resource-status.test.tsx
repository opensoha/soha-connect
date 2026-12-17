import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, getPortalBootstrap } from '@/api'
import { NetworkResourceStatus } from '@/network-resource-status'
import { useAppStore } from '@/store'
import type { Bootstrap, PortalBootstrap, Principal } from '@/types'

vi.mock('@/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/api')>(),
  getPortalBootstrap: vi.fn(),
}))

const user: Principal = {
  userId: 'employee', userName: 'employee', email: '', roles: [], teams: [], projects: [], tags: [],
}
const authority: Bootstrap = {
  user, currentUser: user, permissionSnapshot: { permissionKeys: ['identity.portal.view'] }, branding: {},
}
const directory: PortalBootstrap = {
  principal: user, applications: [], favorites: [], recent: [], categories: [],
  security: { principal: user, mfaEnabled: false, linkedSources: [], activeSession: 1 },
}

describe('network resource observation', () => {
  const app = useAppStore.getState()
  let container: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.mocked(getPortalBootstrap).mockResolvedValue(directory)
    app.setLocale('en_US')
    app.commitSession({ user, accessToken: 'example-session' }, authority)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(<dl><NetworkResourceStatus pathScope="fixture-1" /></dl>))
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    app.clearSession()
    app.setLocale('zh_CN')
    vi.useRealTimers()
  })

  const check = async () => {
    const button = container.querySelector('button')
    expect(button).toBeTruthy()
    await act(async () => button?.click())
  }

  it.each([
    [new ApiError(403, 'forbidden', 'Forbidden'), 'Access denied'],
    [new ApiError(0, 'network_error', 'Request failed'), 'Read failed'],
  ])('does not keep a reachable result after a failed read', async (failure, status) => {
    await check()
    expect(container.textContent).toContain('Application directory · Reachable')
    vi.mocked(getPortalBootstrap).mockRejectedValueOnce(failure)
    await check()
    expect(container.textContent).toContain(`Application directory · ${status}`)
    expect(container.textContent).not.toContain('Reachable')
  })

  it('expires the last result and ignores a late response to a timed-out read', async () => {
    await check()
    expect(container.textContent).toContain('Application directory · Reachable')
    await act(async () => vi.advanceTimersByTimeAsync(60_000))
    expect(container.textContent).toContain('Application directory · Not checked')
    expect(container.querySelector('time')).toBeNull()

    let resolve!: (value: PortalBootstrap) => void
    vi.mocked(getPortalBootstrap).mockReturnValueOnce(new Promise((result) => { resolve = result }))
    await check()
    await act(async () => vi.advanceTimersByTimeAsync(8_000))
    const signal = vi.mocked(getPortalBootstrap).mock.lastCall?.[0]?.signal
    expect(signal?.aborted).toBe(true)
    expect(container.textContent).toContain('Application directory · Check timed out')
    await act(async () => resolve(directory))
    expect(container.textContent).not.toContain('Reachable')
  })

  it('aborts an in-flight read when the session changes and hides the action on permission loss', async () => {
    let resolve!: (value: PortalBootstrap) => void
    vi.mocked(getPortalBootstrap).mockReturnValueOnce(new Promise((result) => { resolve = result }))
    await check()
    const signal = vi.mocked(getPortalBootstrap).mock.lastCall?.[0]?.signal
    await act(async () => app.commitSession({ user, accessToken: 'new-session' }, authority))
    expect(signal?.aborted).toBe(true)
    await act(async () => resolve(directory))
    expect(container.textContent).toContain('Application directory · Not checked')
    await check()
    expect(container.textContent).toContain('Application directory · Reachable')
    await act(async () => app.setBootstrap({ ...authority, permissionSnapshot: { permissionKeys: [] } }))
    expect(container.textContent).toContain('Application directory · Access denied')
    expect(container.querySelector('time, button')).toBeNull()
  })
})
