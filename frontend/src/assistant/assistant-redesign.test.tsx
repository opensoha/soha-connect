import { StyleProvider, createCache } from '@ant-design/cssinjs'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App, ConfigProvider } from 'antd'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssistantPage } from '@/assistant'
import { assistantApi, streamAssistant } from '@/assistant-api'
import { meshApi } from '@/assistant-mesh-api'
import { useAppStore } from '@/store'

vi.mock('@/assistant-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/assistant-api')>()),
  assistantApi: {
    chatMain: vi.fn().mockResolvedValue({ id: 'chat-main', title: '主聊天' }),
    session: vi.fn().mockImplementation(async (id: string, personal: boolean) => {
      if (personal && id === 'main') {
        return { id, title: '主聊天', metadata: { conversationKind: 'personal_main' } }
      }
      if (personal && id === 'side-1') {
        return { id, title: '发布检查', metadata: { conversationKind: 'personal_side' } }
      }
      if (personal && id === 'side-2') {
        return { id, title: '网络诊断', metadata: { conversationKind: 'personal_side' } }
      }
      return null
    }),
    chatSessions: vi.fn().mockResolvedValue([
      { id: 'chat-main', title: '普通 Chat', metadata: { conversationKind: 'main' } },
    ]),
    chatTasks: vi.fn().mockResolvedValue([]),
    chatSide: vi.fn(),
    runtimeProfiles: vi.fn().mockResolvedValue([]),
    selectRuntimeProfile: vi.fn(),
    access: vi.fn().mockResolvedValue({ userId: 'user-1', status: 'approved', version: 1 }),
    requestAccess: vi.fn(),
    environmentTemplates: vi.fn().mockResolvedValue([]),
    changeEnvironment: vi.fn(),
    deleteEnvironmentData: vi.fn(),
    exportEnvironmentData: vi.fn().mockResolvedValue(null),
    environment: vi.fn().mockResolvedValue({
      assistantId: 'assistant-1',
      state: 'unprovisioned',
      version: 0,
      dataInitialized: false,
    }),
    catalog: vi.fn().mockResolvedValue({
      modelOptions: [{ publicModel: 'model-A', reasoningEfforts: ['low', 'high'] }],
      adapters: [],
      dataSources: [],
      analysisProfiles: [],
    }),
    metrics: vi.fn().mockResolvedValue([]),
    knowledgeBases: vi.fn().mockResolvedValue([]),
    memories: vi.fn().mockResolvedValue([]),
    saveMemoryPolicy: vi.fn(),
    memoryPolicies: vi.fn().mockResolvedValue([]),
    saveMemory: vi.fn(),
    deleteMemory: vi.fn(),
    inspections: vi.fn().mockResolvedValue([]),
    ensure: vi.fn().mockResolvedValue({
      id: 'assistant-1',
      name: 'Heya',
      mainSessionId: 'main',
    }),
    sessions: vi.fn().mockResolvedValue([
      { id: 'main', title: '主聊天', metadata: { conversationKind: 'personal_main' } },
      { id: 'side-1', title: '发布检查', metadata: { conversationKind: 'personal_side' } },
      { id: 'side-2', title: '网络诊断', metadata: { conversationKind: 'personal_side' } },
    ]),
    messages: vi.fn().mockResolvedValue([
      { id: 'm1', sessionId: 'main', role: 'assistant', content: '你好，有什么可以帮你？', createdAt: '2026-12-12T00:00:00Z' },
    ]),
    tasks: vi.fn().mockResolvedValue([]),
    findRequest: vi.fn(),
    artifacts: vi.fn().mockResolvedValue([]),
    rename: vi.fn(),
    side: vi.fn(),
    archiveSession: vi.fn(),
    cancel: vi.fn(),
    events: vi.fn().mockResolvedValue({
      items: [],
      nextSequence: 0,
      hasMore: false,
      resyncRequired: false,
    }),
    resume: vi.fn(),
    approvals: vi.fn(),
    decide: vi.fn(),
  },
  streamAssistant: vi.fn(),
}))

vi.mock('@/assistant-mesh-api', () => ({
  meshApi: {
    profile: vi.fn().mockResolvedValue({ open: true, away: false, intro: '我在这里', retentionDays: 7 }),
    setProfile: vi.fn(),
    search: vi.fn().mockResolvedValue([
      { ownerId: 'owner-2', name: 'OpsHelper', intro: '负责发布与回滚', away: false, topics: ['发布'] },
      { ownerId: 'owner-3', name: 'NetHelper', intro: '负责网关排障', away: false, topics: ['网络'] },
    ]),
    preview: vi.fn(),
    ask: vi.fn(),
    inquiries: vi.fn().mockResolvedValue([]),
    reply: vi.fn(),
    replyAndPublish: vi.fn(),
    draft: vi.fn(),
    create: vi.fn(),
    getAsset: vi.fn(),
    workPulsePolicy: vi.fn().mockResolvedValue({ defaultLifetimeHours: 48, maxLifetimeDays: 20 }),
    updateAsset: vi.fn(),
    assetAction: vi.fn(),
  },
}))

describe('Chat & Heya Minimal-Focus + Base UI Redesign', () => {
  let root: Root | undefined
  let node: HTMLDivElement | undefined
  let client: QueryClient | undefined

  const principal = {
    userId: 'user-1',
    userName: 'tester',
    email: '',
    roles: [],
    teams: [],
    projects: [],
    tags: [],
  }

  async function settle() {
    for (let attempt = 0, stable = 0; attempt < 30 && stable < 2; attempt++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
      })
      stable = client?.isFetching() ? 0 : stable + 1
    }
  }

  async function renderHeya({
    width = 1280,
    locale = 'zh_CN' as 'zh_CN' | 'en_US',
    permissions = ['ai.gateway.approvals.view', 'ai.gateway.approvals.approve'],
    ordinary = false,
  } = {}) {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: width,
    })
    useAppStore.setState({
      locale,
      bootstrap: {
        user: principal,
        currentUser: principal,
        branding: {},
        permissionSnapshot: {
          permissionKeys: ['observe.ai.chat', ...permissions],
        },
      },
    })
    node = document.createElement('div')
    document.body.appendChild(node)
    root = createRoot(node)
    const stylesEl = document.createElement('div')
    const cache = createCache()
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await act(async () => {
      root!.render(
        <StyleProvider container={stylesEl} cache={cache}>
          <QueryClientProvider client={client!}>
            <ConfigProvider>
              <App>
                <MemoryRouter initialEntries={[ordinary ? '/chat' : '/assistant']}>
                  <AssistantPage ordinary={ordinary} />
                </MemoryRouter>
              </App>
            </ConfigProvider>
          </QueryClientProvider>
        </StyleProvider>,
      )
    })
    await settle()
    return node
  }

  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
  })

  afterEach(async () => {
    await act(async () => root?.unmount())
    node?.remove()
    client?.clear()
    useAppStore.setState({ bootstrap: null, host: null, locale: 'zh_CN' })
    localStorage.clear()
  })

  it('renders pure Minimal-Focus canvas without permanent sidebar and toggles Topic Drawer via button & ⌘\\', async () => {
    const el = await renderHeya({ width: 1280 })

    // No permanent topic sidebar or inspector on initial render
    expect(el.querySelector('.app-assistant-topic-drawer')).toBeNull()
    expect(el.querySelector('.app-assistant-inspector')).toBeNull()
    expect(el.querySelector('textarea[aria-label="给助手发消息"]')).toBeTruthy()

    // Open via header topic pill
    const pill = el.querySelector<HTMLButtonElement>('[aria-label="切换话题"]')!
    await act(async () => pill.click())
    await settle()

    const drawer = el.querySelector('.app-assistant-topic-drawer')
    expect(drawer).toBeTruthy()
    expect(drawer?.textContent).toContain('发布检查')
    expect(drawer?.textContent).toContain('网络诊断')

    // Filter topics inside drawer
    const filterInput = el.querySelector<HTMLInputElement>('input[aria-label="筛选话题…"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(filterInput, '网络')
      filterInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(drawer?.textContent).toContain('网络诊断')
    expect(drawer?.textContent).not.toContain('发布检查')

    // Select filtered topic -> switches session and closes drawer
    const netTopic = [...drawer!.querySelectorAll<HTMLButtonElement>('.app-assistant-topic-item')].find(
      (btn) => btn.textContent?.includes('网络诊断'),
    )!
    await act(async () => netTopic.click())
    await settle()
    expect(assistantApi.messages).toHaveBeenCalledWith('side-2')
    expect(el.querySelector('.app-assistant-topic-drawer')).toBeNull()

    // Toggle via Cmd+\ keyboard shortcut and close with Esc
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', metaKey: true, bubbles: true }))
    })
    expect(el.querySelector('.app-assistant-topic-drawer')).toBeTruthy()

    await act(async () => {
      el.querySelector('.app-assistant-topic-drawer')?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    await settle()
    expect(el.querySelector('.app-assistant-topic-drawer')).toBeNull()
  })

  it('docks resizable Inspector side-by-side on wide viewports and scopes overlay on 960px with scrollTop restoration', async () => {
    const el = await renderHeya({ width: 1280 })

    // Open Tasks tab -> chat stays mounted side-by-side
    const tasksBtn = el.querySelector<HTMLButtonElement>('button[aria-label="任务"]')!
    await act(async () => tasksBtn.click())
    await settle()

    expect(el.querySelector('.app-assistant-chat')).toBeTruthy()
    const inspector = el.querySelector<HTMLElement>('.app-assistant-inspector:not(.is-overlay)')!
    expect(inspector).toBeTruthy()
    const resizer = el.querySelector<HTMLElement>('[role="separator"]')!
    expect(resizer).toBeTruthy()
    expect(resizer.getAttribute('aria-valuenow')).toBe('420')

    // Resize via ArrowLeft (widens) and double-click resets
    await act(async () => {
      resizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    })
    expect(resizer.getAttribute('aria-valuenow')).toBe('444')
    expect(localStorage.getItem('soha.assistant.inspectorWidth')).toBe('444')

    await act(async () => {
      resizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(resizer.getAttribute('aria-valuenow')).toBe('420')

    // Narrow viewport (960px): scoped overlay inside .app-assistant + scrollTop restore
    await act(async () => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 960 })
      window.dispatchEvent(new Event('resize'))
    })
    await settle()

    const scrollContainer = el.querySelector<HTMLDivElement>('.app-assistant-messages')!
    let scrollVal = 310
    Object.defineProperty(scrollContainer, 'scrollTop', {
      configurable: true,
      get: () => scrollVal,
      set: (v: number) => {
        scrollVal = v
      },
    })

    // Close and re-open at 960px to verify scroll capture & restore
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="关闭详情"]')!.click())
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="任务"]')!.click())
    expect(el.querySelector('.app-assistant-inspector.is-overlay')).toBeTruthy()

    scrollVal = 0
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="关闭详情"]')!.click())
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
    })
    expect(scrollVal).toBe(310)
  })

  it('supports keyboard-navigable / slash commands and @ colleague mention chips without auto-sending', async () => {
    const el = await renderHeya({ width: 1280 })
    const textarea = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="给助手发消息"]')!

    // Slash palette: type /ta -> Enter opens Tasks inspector
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(textarea, '/ta')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const slashListbox = el.querySelector('[role="listbox"]')
    expect(slashListbox).toBeTruthy()
    expect(slashListbox?.textContent).toContain('查看后台任务')

    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await settle()
    expect(el.querySelector('.app-assistant-inspector')).toBeTruthy()
    expect(textarea.value).toBe('')

    // Close inspector first
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="关闭详情"]')!.click())

    // @ mention palette: preserve preceding text, ArrowDown + Enter inserts structured chip
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
        textarea,
        '请问回滚流程 @',
      )
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()

    const mentionListbox = el.querySelector('[role="listbox"]')
    expect(mentionListbox).toBeTruthy()
    expect(mentionListbox?.textContent).toContain('OpsHelper')
    expect(mentionListbox?.textContent).toContain('NetHelper')

    // ArrowDown moves selection to NetHelper, Enter picks it as a chip
    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(el.querySelector('.app-assistant-mention-chip')?.textContent).toContain('@NetHelper')
    expect(textarea.value).toBe('请问回滚流程')
    expect(meshApi.ask).not.toHaveBeenCalled()

    // Submitting routes to Mesh preview confirmation inside Inspector without calling streamAssistant
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="发送"]')!.click())
    await settle()
    expect(el.querySelector('.app-assistant-inspector')?.textContent).toContain('助手互联')
    expect(streamAssistant).not.toHaveBeenCalled()
    expect(meshApi.ask).not.toHaveBeenCalled()
  })

  it('unpins smart scroll on scroll-up and re-pins when clicking scroll-to-bottom pill', async () => {
    const el = await renderHeya({ width: 1280 })
    await vi.waitFor(() => expect(el.textContent).toContain('你好，有什么可以帮你？'))
    const scroller = el.querySelector<HTMLDivElement>('.app-assistant-messages')!

    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1000 })
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 400 })
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, writable: true, value: 100 })
    scroller.scrollTo = vi.fn()

    await act(async () => {
      scroller.dispatchEvent(new Event('scroll'))
    })

    const jumpBtn = el.querySelector<HTMLButtonElement>('.app-assistant-scroll-bottom-btn')!
    expect(jumpBtn).toBeTruthy()
    expect(jumpBtn.textContent).toContain('回到底部')

    await act(async () => jumpBtn.click())
    expect(scroller.scrollTo).toHaveBeenCalled()
    expect(el.querySelector('.app-assistant-scroll-bottom-btn')).toBeNull()
  })

  it('renders collapsible execution timeline and structured approval card with Base UI AlertDialog', async () => {
    vi.mocked(assistantApi.messages).mockResolvedValueOnce([
      {
        id: 'm-exec',
        sessionId: 'main',
        role: 'assistant',
        content: '准备部署变更',
        createdAt: '2026-12-12T00:00:00Z',
        metadata: {
          agentRunId: 'run-exec',
          toolExecutions: [
            {
              id: 't1',
              toolName: 'change.request',
              adapterId: 'deploy',
              status: 'completed',
              output: { relatedIds: { approvalRequestId: 'appr-1' } },
            },
          ],
        },
      },
    ] as never)
    vi.mocked(assistantApi.tasks).mockResolvedValueOnce([
      {
        id: 'run-exec',
        sessionId: 'main',
        status: 'running',
        providerKind: 'dsh',
        executionOwner: 'external',
        toolExecutions: [
          {
            id: 't1',
            toolName: 'change.request',
            adapterId: 'deploy',
            status: 'completed',
            output: { relatedIds: { approvalRequestId: 'appr-1' } },
          },
        ],
      },
    ] as never)
    vi.mocked(assistantApi.approvals).mockResolvedValue({
      id: 'appr-1',
      toolName: 'docker.projects.deploy.trigger',
      toolInput: { environment: 'staging', service: 'api-gateway' },
      status: 'pending',
    } as never)
    vi.mocked(assistantApi.decide).mockResolvedValue({} as never)

    const el = await renderHeya({ width: 1280 })
    await settle()

    // Collapsible execution steps
    const stepsTrigger = el.querySelector<HTMLButtonElement>('.app-assistant-steps-trigger')!
    expect(stepsTrigger.textContent).toContain('执行步骤')
    await act(async () => stepsTrigger.click())
    expect(el.querySelector('.app-assistant-steps-panel')?.textContent).toContain('change.request')

    // Structured approval fields visible without opening raw JSON
    const approval = el.querySelector('.app-assistant-approval')!
    expect(approval.textContent).toContain('staging')
    expect(approval.textContent).toContain('api-gateway')

    // Clicking approve opens Base UI AlertDialog
    const approveBtn = [...approval.querySelectorAll('button')].find(
      (btn) => btn.textContent?.trim() === '批准',
    )!
    await act(async () => approveBtn.click())
    const dialog = document.body.querySelector('[role="alertdialog"]')!
    expect(dialog).toBeTruthy()
    expect(dialog.textContent).toContain('批准并执行已保存的变更？')

    const confirmBtn = [...dialog.querySelectorAll('button')].find(
      (btn) => btn.textContent?.trim() === '批准并执行',
    )!
    await act(async () => confirmBtn.click())
    await settle()
    expect(assistantApi.decide).toHaveBeenCalledWith('appr-1', 'approve')
  })

  it('switches cleanly to en_US across header, topic drawer, composer, and inspector', async () => {
    const el = await renderHeya({ width: 1280, locale: 'en_US' })

    expect(el.querySelector('button[aria-label="Tasks"]')).toBeTruthy()
    expect(el.querySelector('button[aria-label="Results"]')).toBeTruthy()
    expect(el.querySelector('button[aria-label="Me"]')).toBeTruthy()
    expect(el.querySelector('textarea[placeholder*="mention a colleague"]')).toBeTruthy()

    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Switch topics"]')!.click())
    expect(el.querySelector('.app-assistant-topic-drawer')?.textContent).toContain('Topics')
    expect(el.querySelector('.app-assistant-topic-drawer')?.textContent).toContain('Main chat')

    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Tasks"]')!.click())
    expect(el.querySelector('.app-assistant-inspector')?.textContent).toContain('Background tasks')
  })
})
