import { EnvironmentOutlined } from '@ant-design/icons'
import { Button } from 'antd'
import { useInRouterContext, useNavigate } from 'react-router-dom'
import { useSpaceText } from '@/i18n/space-i18n'
import { saveSpaceReturnContext } from './space-return-context'

export type LocatePersonKind = 'author' | 'colleague' | 'requester'

export interface LocatePersonButtonProps {
  userId?: string | null
  displayName?: string
  kind: LocatePersonKind
  fromPath: string
  returnLabel: string
  scrollTop?: number
  size?: 'small' | 'middle'
  type?: 'default' | 'text' | 'link'
}

export function LocatePersonButton(props: LocatePersonButtonProps) {
  const inRouter = useInRouterContext()
  const trimmedId = props.userId?.trim()
  if (!inRouter || !trimmedId) return null
  return <LocatePersonButtonRouted {...props} userId={trimmedId} />
}

function LocatePersonButtonRouted({
  userId,
  displayName,
  kind,
  fromPath,
  returnLabel,
  scrollTop,
  size = 'small',
  type = 'default',
}: Omit<LocatePersonButtonProps, 'userId'> & { userId: string }) {
  const navigate = useNavigate()
  const spaceText = useSpaceText()

  const label =
    kind === 'author'
      ? spaceText.locateAuthor
      : kind === 'requester'
        ? spaceText.locateRequester
        : spaceText.locateColleague

  const handleClick = (event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation()
    saveSpaceReturnContext({
      fromPath,
      label: returnLabel,
      scrollTop,
    })
    const params = new URLSearchParams()
    params.set('locateUserId', userId)
    if (displayName?.trim()) {
      params.set('name', displayName.trim())
    }
    navigate(`/space?${params.toString()}`)
  }

  return (
    <Button
      aria-label={displayName ? `${label} ${displayName}` : label}
      icon={<EnvironmentOutlined />}
      onClick={handleClick}
      size={size}
      type={type}
    >
      {label}
    </Button>
  )
}
