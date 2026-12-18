import { useRef, useState } from 'react'
import { Alert, Button, Descriptions, Modal, Popconfirm, Space, Switch, Tag } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { getLocalProxyInterception, setLocalProxyInterception } from '@/native/host'
import { useNetworkText } from '@/i18n/network-i18n'

export function InterceptionPanel({scopeKey = "local", hideTitle = false}:{scopeKey?:string; hideTitle?:boolean}) {
 const net = useNetworkText()
 const query = useQuery({queryKey:['local-proxy-interception',scopeKey],queryFn:getLocalProxyInterception,retry:false,refetchInterval:5000,refetchIntervalInBackground:false})
 const [busy,setBusy] = useState(false)
 const locked = useRef(false)
 const [feedback,setFeedback] = useState('')
 const [pending,setPending] = useState<{systemProxy:boolean;tun:boolean}|null>(null)
 const d = query.data
 const transitional = d?.state === 'preparing' || d?.state === 'stopping'
 const reloadFailed = d?.state === 'failed' && d.reasonCode === 'native_reload_failed' && !d.cleanupPending && !d.systemProxy && !d.tun
 const recovery = !!d && !reloadFailed && (d.cleanupPending || ['cleanup_pending','failed','suspended'].includes(d.state))
 const retryDisabled = !d || (d.desiredSystemProxy && !d.capabilities.systemProxy) || (d.desiredTUN && !d.capabilities.tun)
 const known = !!d && ['inactive','preparing','active','stopping','suspended','cleanup_pending','failed'].includes(d.state)
 const disabled = busy || transitional || !known || !d || query.isError || query.isFetching
 async function apply(systemProxy:boolean,tun:boolean) {
  if (!d || locked.current || disabled || ((systemProxy || tun) && recovery) || (systemProxy && !d.capabilities.systemProxy) || (tun && !d.capabilities.tun)) return
  locked.current = true; setBusy(true); setPending(null); setFeedback('')
  try {
   await setLocalProxyInterception({requestId:crypto.randomUUID(),expectedGeneration:d.generation,systemProxy,tun})
   setFeedback(net.interceptionRequestReturned)
  } catch {
   setFeedback(net.interceptionRequestUnconfirmed)
  } finally {
   await query.refetch(); locked.current = false; setBusy(false)
  }
 }
 const labels:Record<string,string> = {
  inactive:net.interceptionStateInactive,
  preparing:net.interceptionStatePreparing,
  active:net.interceptionStateActive,
  stopping:net.interceptionStateStopping,
  suspended:net.interceptionStateSuspended,
  cleanup_pending:net.interceptionStateCleanupPending,
  failed:net.interceptionStateFailed,
 }
 const scope = net.interceptionScope
 const systemScope = d?.impact.systemProxyScope?.trim() || net.interceptionUnknown
 const networkService = d?.impact.networkService?.trim() || net.interceptionUnknown
 const confirmedScope = `${net.interceptionSystemProxyScope}: ${systemScope} · ${net.interceptionNetworkService}: ${networkService}`
 const confirmation = <><p>{scope}</p><p>{confirmedScope}</p></>
 const actual = (value:boolean) => value ? net.interceptionStateActive : net.interceptionStateInactive
 const reasons:Record<string,string> = {
  trusted_native_ui_unavailable:net.interceptionReasonTrustedNativeUiUnavailable,
  native_interception_not_configured:net.interceptionReasonNativeInterceptionNotConfigured,
  native_journal_unreadable:net.interceptionReasonNativeJournalUnreadable,
  native_reload_failed:net.interceptionReasonNativeReloadFailed,
  native_apply_failed:net.interceptionReasonNativeApplyFailed,
  native_restore_conflict:net.interceptionReasonNativeRestoreConflict,
  native_session_or_network_changed:net.interceptionReasonNativeSessionOrNetworkChanged,
  native_ui_scope_required:net.interceptionReasonNativeUiScopeRequired,
  native_ui_scope_mismatch:net.interceptionReasonNativeUiScopeMismatch,
  native_ui_scope_expired:net.interceptionReasonNativeUiScopeExpired,
  native_ui_scope_changed:net.interceptionReasonNativeUiScopeChanged,
 }
 const reason = d?.reasonCode || d?.capabilities.reasonCode
 return <section aria-label={net.interceptionNetworkTakeover} className="proxy-interception-panel">
 {!hideTitle ? <h3>{net.interceptionNetworkTakeover}</h3> : null}<p>{scope}</p>
 <Space wrap><Tag>{d ? labels[d.state] || net.interceptionUnknownState : net.interceptionUnknownState}</Tag><Button loading={query.isFetching} onClick={()=>void query.refetch()}>{net.interceptionRefresh}</Button></Space>
 {query.isError && <Alert showIcon type="warning" title={net.interceptionReadFailed}/>}
 {feedback && <Alert role="status" showIcon type="info" title={feedback}/>}
 {reason && <Alert showIcon type="warning" title={reasons[reason] || net.interceptionReviewLocalState}/>}
 {d && <>
 <Descriptions column={1} size="small" items={[
  {key:'system',label:net.interceptionSystemProxyTarget,children:<Space><Switch aria-label={net.interceptionSystemProxyTarget} checked={d.desiredSystemProxy} disabled={disabled || recovery || (!d.capabilities.systemProxy && !d.desiredSystemProxy)} onChange={value=>setPending({systemProxy:value,tun:d.desiredTUN})}/><span>{net.interceptionObservedPrefix}{actual(d.systemProxy)}</span></Space>},
  {key:'tun',label:net.interceptionTunTarget,children:<Space><Switch aria-label={net.interceptionTunTarget} checked={d.desiredTUN} disabled={disabled || recovery || (!d.capabilities.tun && !d.desiredTUN)} onChange={value=>setPending({systemProxy:d.desiredSystemProxy,tun:value})}/><span>{net.interceptionObservedPrefix}{actual(d.tun)}</span></Space>},
  {key:'scope',label:net.interceptionSystemProxyScope,children:systemScope},
  {key:'network',label:net.interceptionNetworkService,children:networkService},
  {key:'impact',label:net.interceptionBackendImpact,children:`IPv4: ${d.impact.ipv4 ? net.interceptionIncluded : net.interceptionExcluded} · IPv6: ${d.impact.ipv6 ? net.interceptionIncluded : net.interceptionExcluded} · DNS: ${d.impact.dns ? net.interceptionManaged : net.interceptionExcluded}`},
  {key:'time',label:net.interceptionLastObserved,children:d.observedAt || '—'},
 ]}/>
 {(!d.capabilities.systemProxy || !d.capabilities.tun) && <Alert type="warning" showIcon title={net.interceptionCapabilitiesUnavailable}/>}
 {recovery && <Alert type="warning" showIcon title={net.interceptionRestoreFirst}/>}
 <Space wrap>
 {(recovery || d.desiredSystemProxy || d.desiredTUN || d.systemProxy || d.tun) && <Popconfirm placement="bottomLeft" styles={{root:{maxWidth:'calc(100vw - 32px)'}}} title={net.interceptionDisableConfirm} description={confirmation} onConfirm={()=>apply(false,false)} disabled={disabled}><Button disabled={disabled}>{net.interceptionDisableAndRestore}</Button></Popconfirm>}
 {!recovery && (d.desiredSystemProxy !== d.systemProxy || d.desiredTUN !== d.tun) && <Popconfirm placement="bottomLeft" styles={{root:{maxWidth:'calc(100vw - 32px)'}}} title={net.interceptionRetryConfirm} description={confirmation} onConfirm={()=>apply(d.desiredSystemProxy,d.desiredTUN)} disabled={disabled || retryDisabled}><Button disabled={disabled || retryDisabled}>{net.interceptionRetryTarget}</Button></Popconfirm>}
 </Space>
 </>}
 <Modal centered open={!!pending} title={net.interceptionChangeConfirm} onCancel={()=>setPending(null)} onOk={()=>pending && apply(pending.systemProxy,pending.tun)} okButtonProps={{disabled}} okText={net.interceptionConfirmChange} cancelText={net.interceptionCancel}>
  {confirmation}
  <p>{pending && `HTTP(S): ${pending.systemProxy ? net.interceptionOn : net.interceptionOff} · TUN: ${pending.tun ? net.interceptionOn : net.interceptionOff}`}</p>
 </Modal>
 </section>
}
