import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react'

export interface SidebarTopicItem {
  id: string
  title: string
}

export interface AssistantSidebarTopicsState {
  ordinary: boolean
  mainSessionId: string
  activeSessionId: string
  sideTopics: SidebarTopicItem[]
  onSelectSession: (sessionId: string) => void
  onCreateSideTopic: () => void
}

interface AssistantTopicsContextValue {
  topics: AssistantSidebarTopicsState | null
  hasHostSidebar: boolean
  setTopics: (state: AssistantSidebarTopicsState | null) => void
}

const AssistantTopicsContext = createContext<AssistantTopicsContextValue>({
  topics: null,
  hasHostSidebar: false,
  setTopics: () => undefined,
})

export function AssistantTopicsProvider({ children }: { children: ReactNode }) {
  const [topics, setTopicsState] = useState<AssistantSidebarTopicsState | null>(null)
  const setTopics = useCallback((next: AssistantSidebarTopicsState | null) => {
    setTopicsState(next)
  }, [])
  const value = useMemo(
    () => ({ topics, hasHostSidebar: true, setTopics }),
    [topics, setTopics],
  )
  return (
    <AssistantTopicsContext.Provider value={value}>
      {children}
    </AssistantTopicsContext.Provider>
  )
}

export function useAssistantTopicsHost() {
  return useContext(AssistantTopicsContext)
}
