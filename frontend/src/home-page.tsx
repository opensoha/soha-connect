import { useText } from '@/i18n'
import { Page } from '@/pages'
import { PortalWorkbench } from '@/portal-pages'

export function HomePage() {
  const text = useText()
  return (
    <Page hideHeader title={text.home}>
      <PortalWorkbench />
    </Page>
  )
}
