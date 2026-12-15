import { memo } from 'react'
import { ChatMarkdown, isSafeMarkdownLink } from '@opensoha/chat-ui'
import { openBrowserURL } from '@/native/host'

export { isSafeMarkdownLink }

export const AssistantMarkdown = memo(function AssistantMarkdown({
  content,
  streaming = false,
}: {
  content: string
  streaming?: boolean
}) {
  return (
    <ChatMarkdown
      content={content}
      headingBaseLevel={2}
      onOpenUrl={(url) => void openBrowserURL(url)}
      streaming={streaming}
    />
  )
})
