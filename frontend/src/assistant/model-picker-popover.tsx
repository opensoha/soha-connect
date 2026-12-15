import { ModelPickerPopover as SharedModelPickerPopover } from '@opensoha/chat-ui'
import type { WorkbenchModelPreferences } from '@opensoha/contracts/gen/ts/sohaapi'
import { useQuery } from '@tanstack/react-query'
import { assistantApi } from '@/assistant-api'
import type { AssistantBackgroundSelection } from '@/assistant-background'
import { selectAssistantOwner, useAppStore } from '@/store'

export function ModelPickerPopover({
  selection,
  profilePreferences,
  onChange,
  disabled,
}: {
  selection: AssistantBackgroundSelection
  profilePreferences?: WorkbenchModelPreferences
  onChange: (value: AssistantBackgroundSelection) => void
  disabled: boolean
}) {
  const bootstrap = useAppStore((state) => state.bootstrap)
  const owner = useAppStore(selectAssistantOwner)

  const catalog = useQuery({
    queryKey: ['assistant-catalog', owner],
    queryFn: assistantApi.catalog,
    enabled: bootstrap?.permissionSnapshot.permissionKeys.includes('observe.ai.chat') ?? false,
  })

  return (
    <SharedModelPickerPopover
      catalogLoading={catalog.isPending}
      defaultPublicModel={catalog.data?.defaultPublicModel}
      disabled={disabled}
      modelOptions={catalog.data?.modelOptions}
      onChange={(nextPrefs) =>
        onChange({
          ...selection,
          modelPreferences: nextPrefs,
        })
      }
      preferences={selection.modelPreferences ?? {}}
      profilePreferences={profilePreferences}
    />
  )
}
