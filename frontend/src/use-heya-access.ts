import { useQuery } from '@tanstack/react-query'
import { ApiError } from '@/api'
import { assistantApi } from '@/assistant-api'
import { selectAssistantOwner, useAppStore } from '@/store'

export function useHeyaAccess() {
  const session = useAppStore((state) => state.session)
  const owner = useAppStore(selectAssistantOwner)
  const permissionKeys = useAppStore(
    (state) => state.bootstrap?.permissionSnapshot.permissionKeys,
  )
  const canChat = Boolean(permissionKeys?.includes('observe.ai.chat'))

  const query = useQuery({
    queryKey: ['personal-agent-access', owner],
    queryFn: async () => {
      try {
        return await assistantApi.access()
      } catch (error) {
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
          return null
        }
        throw error
      }
    },
    enabled: Boolean(session && canChat && owner),
    staleTime: 30_000,
    retry: false,
  })

  return {
    canChat,
    heyaEnabled: Boolean(canChat && query.data?.status === 'approved'),
    isLoading: query.isLoading,
    status: query.data?.status,
  }
}
