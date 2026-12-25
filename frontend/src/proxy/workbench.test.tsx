import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { proxyAction, proxyStatus } from '@/native/host'
import { useAppStore } from '@/store'
import type { ProxyWorkbench } from '@/types'
import { ProxyWorkbenchPanel } from './workbench'

vi.mock('@/native/host', () => ({
  setHostAuthRetry: vi.fn(),
  proxyAction: vi.fn(),
  proxyRules: vi.fn(),
  proxyStatus: vi.fn(),
}))

const sample = {
  processEpoch: 'test-episode',
  observedAt: '2026-11-08T00:00:00Z',
}
const active: ProxyWorkbench = {
  engine: 'mihomo', mode: 'managed_follow', deliveryMode: 'mapped_nodes',
  profileId: 'office', bundleId: 'office-bundle', revision: 1, orgRevision: 1, personalRevision: 0,
  state: 'running',
  process: { ownership: 'soha_owned', state: 'running', processEpoch: sample.processEpoch, desiredRunning: true },
  capabilities: [
    { name: 'probe', state: 'available' },
    { name: 'subscription_refresh', state: 'available' },
  ],
  probeProfiles: ['office-latency'],
  nodes: [{ nodeId: 'edge', label: 'Office edge' }],
  groups: [{ groupId: 'office-egress', label: 'Office egress', type: 'select', nodeIds: ['edge'], selectedNodeId: 'edge' }],
  rules: { orgRevision: 1, personalRevision: 0, rules: [], effectiveRules: [], conflicts: [] },
  maskedRules: [],
  traffic: { ...sample, uploadTotal: 0, downloadTotal: 0, uploadBytesPerSecond: null, downloadBytesPerSecond: null, state: 'unavailable' },
  connections: { ...sample, totalActive: 0, returnedCount: 0, truncated: false, items: [] },
  logs: [], diagnostics: [], dns: [],
}

let dispose: (() => Promise<void>) | undefined

afterEach(async () => {
  await dispose?.()
  dispose = undefined
  vi.resetAllMocks()
  useAppStore.setState({ locale: 'zh_CN' })
})

async function mount(data = active) {
  useAppStore.setState({ locale: 'en_US' })
  vi.mocked(proxyStatus).mockResolvedValue(data)
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  dispose = async () => {
    await act(async () => root.unmount())
    client.clear()
    container.remove()
  }

  await act(async () => root.render(<QueryClientProvider client={client}><ProxyWorkbenchPanel /></QueryClientProvider>))
  await vi.waitFor(() => expect(container.querySelector('.proxy-runtime')).toBeTruthy())
  return { client, container }
}

it('retains the action probe result through a status refresh and clears it on configuration change', async () => {
  const { client, container } = await mount()
  const probe = container.querySelector<HTMLButtonElement>('button[aria-label="Probe Office edge"]')
  expect(probe?.disabled).toBe(false)
  vi.mocked(proxyAction).mockResolvedValue({ ...active, probe: { nodeId: 'edge', latencyMilliseconds: 42 } })

  await act(async () => probe!.click())
  expect(proxyAction).toHaveBeenCalledExactlyOnceWith({ kind: 'probe', nodeId: 'edge', probeProfileId: 'office-latency' })
  expect(vi.mocked(proxyStatus).mock.calls.length).toBeGreaterThan(1)
  expect(container.querySelector('.proxy-node-delay')?.textContent).toBe('42 ms')

  const updated = { ...active, revision: 2 }
  vi.mocked(proxyStatus).mockResolvedValue(updated)
  await act(async () => { await client.invalidateQueries({ queryKey: ['proxy-workbench'] }) })
  await vi.waitFor(() => expect(container.querySelector('.proxy-node-delay')?.textContent).toBe('—'))
})

it('requires confirmation before synchronizing an organization subscription', async () => {
  const { container } = await mount()
  vi.mocked(proxyAction).mockResolvedValue({ ...active, revision: 2 })
  vi.mocked(proxyStatus).mockResolvedValue({ ...active, revision: 2 })
  const sync = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Sync organization subscription')
  expect(sync?.disabled).toBe(false)

  await act(async () => sync!.click())
  expect(proxyAction).not.toHaveBeenCalled()
  const confirm = [...document.querySelectorAll<HTMLButtonElement>('.ant-popconfirm button')]
    .find((button) => button.textContent === 'OK')
  await act(async () => confirm!.click())
  expect(proxyAction).toHaveBeenCalledExactlyOnceWith({ kind: 'refresh_subscription' })
  await vi.waitFor(() => expect(container.querySelector('.proxy-subscription-info')?.textContent).toContain('r2'))
})

it('keeps latency testing disabled when there is no approved profile or active process', async () => {
  const { client, container } = await mount({ ...active, probeProfiles: undefined })
  const probe = container.querySelector<HTMLButtonElement>('button[aria-label="Probe Office edge"]')
  expect(probe?.disabled).toBe(true)

  vi.mocked(proxyStatus).mockResolvedValue({ ...active, process: { ...active.process, state: 'stopped' } })
  await act(async () => { await client.invalidateQueries({ queryKey: ['proxy-workbench'] }) })
  await vi.waitFor(() => expect(container.querySelector('.proxy-runtime-status')?.textContent).toContain('Stopped'))
  expect(probe?.disabled).toBe(true)
  expect(proxyAction).not.toHaveBeenCalled()
})
