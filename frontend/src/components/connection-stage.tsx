import type { ReactNode } from 'react'

export function ConnectionStage({ icon, connected, state, stateId, detail, children }: {
  icon: ReactNode
  connected: boolean
  state: string
  stateId?: string
  detail: ReactNode
  children: ReactNode
}) {
  return (
    <div className="connection-stage" data-connected={connected}>
      <div className="connection-symbol" aria-hidden="true">{icon}</div>
      <h2 className="connection-state" id={stateId} role="status">{state}</h2>
      <div className="connection-detail">{detail}</div>
      {children}
    </div>
  )
}
