import type { ReactNode } from 'react'

export function WorkspacePage({
  title,
  description,
  extra,
  layout = 'standard',
  hideHeader = false,
  className,
  children,
}: {
  title: string
  description?: string
  extra?: ReactNode
  layout?: 'standard' | 'canvas'
  hideHeader?: boolean
  className?: string
  children: ReactNode
}) {
  if (layout === 'canvas') {
    return (
      <div className={`page workspace-page workspace-page-canvas${className ? ` ${className}` : ''}`}>
        <h1 className="visually-hidden">{title}</h1>
        <div className="workspace-canvas-body">{children}</div>
      </div>
    )
  }

  return (
    <div className={`page workspace-page workspace-page-standard${className ? ` ${className}` : ''}`}>
      <h1 className="visually-hidden">{title}</h1>
      <div className="workspace-standard-inner">
        {!hideHeader ? (
          <header className="page-bar">
            <div className="page-bar-heading">
              <div className="page-bar-title">{title}</div>
              {description ? <p className="page-bar-subtitle">{description}</p> : null}
            </div>
            {extra ? <div className="page-bar-extra">{extra}</div> : null}
          </header>
        ) : null}
        {children}
      </div>
    </div>
  )
}
