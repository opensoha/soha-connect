import { useState } from 'react'
import { ArrowDownOutlined, ArrowUpOutlined, BranchesOutlined, PlayCircleOutlined, PoweroffOutlined, ReloadOutlined } from '@ant-design/icons'
import { Alert, Button, Descriptions, Empty, Input, Popconfirm, Radio, Skeleton, Space, Tabs, Tag } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { proxyAction, proxyRules, proxyStatus } from '@/native/host'
import { useAppStore } from '@/store'
import { useNetworkText } from '@/i18n/network-i18n'
import type { ProxyAction, ProxyRule, ProxyWorkbench } from '@/types'
import { PersonalRules } from './rules'
import { InterceptionPanel } from './interception'
import './workbench.css'

export function ProxyWorkbenchPanel() {
 const net = useNetworkText()
 const server = useAppStore(s => s.host?.serverUrl)
 const user = useAppStore(s => s.session?.user.userId)
 const query = useQuery({
  queryKey: ['proxy-workbench', server, user],
  queryFn: proxyStatus,
  retry: false,
  refetchInterval: query => query.state.data?.process.state === 'running' ? 3_000 : 10_000,
  refetchIntervalInBackground: false,
 })
 return <section className="proxy-workbench">
  <h1 className="visually-hidden">{net.proxyLocalProxy}</h1>
  {query.isError && <Alert
   type="warning"
   showIcon
   title={net.proxyStatusReadFailed}
   action={<Button icon={<ReloadOutlined />} loading={query.isFetching} onClick={() => void query.refetch()}>{net.proxyRetry}</Button>}
  />}
  {query.isPending ? <Skeleton active paragraph={{rows: 6}} /> : query.data && <Workbench
   key={JSON.stringify([server,user,query.data.profileId])}
   data={query.data}
   readFailed={query.isError}
   refresh={async () => {await query.refetch()}}
  />}
  <details className="proxy-disclosure">
   <summary>{net.proxyNetworkTakeover}</summary>
   <InterceptionPanel hideTitle key={JSON.stringify([server,user])} scopeKey={JSON.stringify([server,user])}/>
  </details>
 </section>
}
function Workbench({data:d,readFailed,refresh}:{data:ProxyWorkbench;readFailed:boolean;refresh:()=>Promise<void>}) {
 const net = useNetworkText()
 const [busy,setBusy] = useState<ProxyAction['kind']>()
 const [feedback,setFeedback] = useState<{text:string; failed?:boolean}>()
 const [probeProfile,setProbeProfile] = useState('')
 const enabled = (name:string) => !readFailed && d.capabilities?.some(c => c.name === name && c.state === 'available')
 const running = d.process.state === 'running'
 const stopped = d.process.state === 'stopped'
 const startable = stopped || d.process.state === 'failed' || d.process.state === 'exited'
 const controllable = enabled('process_control') && d.process.ownership === 'soha_owned'
 const stateLabel = readFailed ? net.proxyObservationStale :
  running ? net.proxyRunning : stopped ? net.proxyStopped : net.proxyAwaitingState
 const sampleKnown = !readFailed && running && d.traffic.state === 'fresh' && d.traffic.processEpoch === d.process.processEpoch
 const totalsKnown = !readFailed && running && d.traffic.state !== 'unavailable' && d.traffic.processEpoch === d.process.processEpoch
 const connectionsKnown = enabled('connections') && running && d.connections.processEpoch === d.process.processEpoch
 const groups = d.groups || []
 const simulated = d.diagnostics?.some(item => item.code === 'demo_simulation')
 async function act(input:ProxyAction) {
  setBusy(input.kind)
  setFeedback(undefined)
  try {
   const result = await proxyAction(input)
   if (input.kind === 'close') {
    const sameProcess = result.connections.processEpoch === input.processEpoch
    const remains = result.connections.items?.some(c => c.connectionId === input.connectionId)
    setFeedback({text:!sameProcess ? net.proxyProcessChanged : remains ? net.proxyConnectionStillObserved : net.proxyConnectionGone})
   }
   await refresh()
  } catch {
   setFeedback({text:net.proxyOperationFailed,failed:true})
   await refresh()
  } finally {
   setBusy(undefined)
  }
 }
 const control = (kind:ProxyAction['kind'],label:string,name='process_control') => <Button key={kind} loading={busy === kind} disabled={Boolean(busy) || !enabled(name) || name === 'process_control' && !controllable} onClick={() => void act({kind})}>{label}</Button>
 const ruleView = (rules:ProxyRule[]) => rules.length ? <ol>{rules.map(r=><li key={r.ruleId}><Tag>{r.source}</Tag>{r.matcher.type}: {r.matcher.value || '*'} → {r.action.type} {r.action.targetId} {!r.enabled && net.proxyDisabledSuffix}</li>)}</ol> : <Empty />
 return <>
 {feedback && <Alert showIcon type={feedback.failed ? 'warning' : 'info'} title={feedback.text}/>}
 <section className="proxy-panel" aria-label="Mihomo">
  <header className="proxy-runtime">
   <div className="proxy-runtime-mark"><BranchesOutlined /></div>
   <div className="proxy-runtime-name"><h2>Mihomo</h2><p>{simulated ? net.proxySimulated : d.process.ownership === 'soha_owned' ? net.proxySohaManaged : net.proxyExternallyManaged}</p></div>
   <Tag color={!readFailed && running ? 'success' : 'default'}>{stateLabel}</Tag>
   <Space wrap>
    <Button type="primary" icon={<PlayCircleOutlined />} loading={busy === 'start'} disabled={Boolean(busy) || !controllable || !startable} onClick={() => void act({kind:'start'})}>{net.proxyStart}</Button>
    <Popconfirm title={net.proxyStopConfirmTitle} description={net.proxyStopConfirmBody} onConfirm={() => act({kind:'stop'})} disabled={!controllable || !running || Boolean(busy)}>
     <Button icon={<PoweroffOutlined />} loading={busy === 'stop'} disabled={Boolean(busy) || !controllable || !running}>{net.proxyStop}</Button>
    </Popconfirm>
   </Space>
  </header>
  <div className="proxy-traffic" aria-label={net.proxyTraffic}>
   <TrafficMetric icon={<ArrowUpOutlined />} label={net.proxyUploadRate} rate={sampleKnown ? d.traffic.uploadBytesPerSecond : null} total={totalsKnown ? d.traffic.uploadTotal : null} totalLabel={net.proxyTotalUpload}/>
   <TrafficMetric icon={<ArrowDownOutlined />} label={net.proxyDownloadRate} rate={sampleKnown ? d.traffic.downloadBytesPerSecond : null} total={totalsKnown ? d.traffic.downloadTotal : null} totalLabel={net.proxyTotalDownload}/>
   <div className="proxy-traffic-metric"><span>{net.proxyActiveConnections}</span><strong>{connectionsKnown ? d.connections.totalActive : '—'}</strong><small>{connectionsKnown ? net.proxyCurrentProcessSample : net.proxyNoSample}</small></div>
  </div>
 </section>
 {d.deliveryMode === 'direct_subscription' && <Alert type="warning" showIcon title={net.proxyDirectWarning}/>}
 <section className="proxy-panel proxy-nodes">
  <h2>{net.proxyNodeSelection}</h2>
  <p>{running ? net.proxyChooseNode : net.proxyStartToSwitchNodes}</p>
  {groups.length ? groups.map(group => <div className="proxy-node-group" key={group.groupId}>
   <strong>{group.label}</strong>
   <Radio.Group
    aria-label={group.label}
    className="proxy-node-options"
    disabled={Boolean(busy) || !running || !enabled('select') || group.type !== 'select'}
    value={group.selectedNodeId}
    onChange={event=>void act({kind:'select',groupId:group.groupId,nodeId:event.target.value})}
   >
    {group.nodeIds.map(id=><Radio key={id} value={id}>{d.nodes.find(node => node.nodeId === id)?.label || id}</Radio>)}
   </Radio.Group>
  </div>) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={net.proxyNoNodes}/>}
 </section>
 <details className="proxy-disclosure">
 <summary>{net.proxyProcessDetails}</summary>
 <Descriptions column={2} items={[{key:'service',label:net.proxyService,children:d.state},{key:'config',label:net.proxyConfiguration,children:d.revision},{key:'mode',label:net.proxyDelivery,children:d.deliveryMode === 'mapped_nodes' ? net.proxyMappedNodes : d.deliveryMode === 'gateway' ? net.proxyGateway : d.deliveryMode === 'direct_subscription' ? net.proxyDirectSubscription : net.proxyUnknown}]} />
 <Space wrap>{control('restart',net.proxyRestart)}{control('repair',net.proxyRepair)}{control('refresh_subscription',net.proxyUpdateSubscription,'subscription_refresh')}</Space>
 <Tabs items={[
 {key:'probe',label:net.proxyNodeProbes,children:<><Input aria-label={net.proxyProbeProfileLabel} value={probeProfile} onChange={e=>setProbeProfile(e.target.value)} placeholder={net.proxyProbeProfilePlaceholder}/>{(d.nodes || []).map(n=><p key={n.nodeId}>{n.label} <Button disabled={Boolean(busy) || !enabled('probe') || !probeProfile.trim()} onClick={()=>void act({kind:'probe',nodeId:n.nodeId,probeProfileId:probeProfile.trim()})}>{net.proxyProbe}</Button>{d.probe?.nodeId===n.nodeId && ` ${d.probe.latencyMilliseconds} ms`}</p>)}</>},
 {key:'rules',label:net.proxyMyRules,children:<PersonalRules data={d} disabled={Boolean(busy) || !enabled('rules')} save={async input=>{const result = await proxyRules(input);await refresh();return result}}/>},
 {key:'effective',label:net.proxyOrganizationRules,children:<><p>{net.proxyRuleOrder}</p>{ruleView(d.rules.effectiveRules || [])}{(d.rules.conflicts || []).map(c=><Alert key={c.ruleId} type="warning" title={`${c.ruleId}: ${c.reasonCode} (${c.blockingRuleId})`}/>)}<h4>{net.proxyMaskedRules}</h4>{ruleView(d.maskedRules || [])}</>},
 {key:'traffic',label:net.proxyConnectionDetails,children:connectionsKnown ? <><p>{d.connections.returnedCount} / {d.connections.totalActive} {d.connections.truncated && net.proxyTruncatedSuffix}</p>{(d.connections.items || []).map(c=><p key={c.connectionId}>{c.destination || c.network || net.proxyConnectionFallback} · ↑ {formatTransfer(c.upload)} ↓ {formatTransfer(c.download)} <Popconfirm title={net.proxyCloseConnectionConfirm} onConfirm={()=>act({kind:'close',connectionId:c.connectionId,processEpoch:d.connections.processEpoch})}><Button disabled={Boolean(busy) || !enabled('close_connection')}>{net.proxyCloseConnection}</Button></Popconfirm></p>)}</> : <p>{net.proxyNoSample}</p>},
 {key:'diagnostics',label:net.proxyDnsLogs,children:<>{(d.diagnostics || []).map(x=><p key={x.code}>{x.state}: {x.message}</p>)}{(d.dns || []).map(x=><p key={x.name}>{x.name}: {x.addresses.join(', ')} · {x.expiresAt}</p>)}<pre style={{whiteSpace:'pre-wrap'}}>{(d.logs || []).map(x=>`${x.occurredAt} ${x.level} ${x.message}`).join('\n')}</pre><details><summary>{net.proxyAdvanced}</summary><p>PID: {d.process.pid ?? '—'}</p>{(d.capabilities || []).map(c=><p key={c.name}>{c.name}: {c.state} {c.reasonCode}</p>)}</details></>}
 ]}/></details></>
}

function TrafficMetric({icon,label,rate,total,totalLabel}:{icon:React.ReactNode;label:string;rate:number|null;total:number|null;totalLabel:string}) {
 return <div className="proxy-traffic-metric">
  <span>{icon} {label}</span>
  <strong>{formatTransfer(rate, '/s')}</strong>
  <small>{totalLabel} {formatTransfer(total)}</small>
 </div>
}

function formatTransfer(bytes:number|null, suffix='') {
 if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '—'
 const units = ['B','KiB','MiB','GiB','TiB']
 const power = bytes ? Math.min(units.length - 1, Math.max(0, Math.floor(Math.log2(bytes) / 10))) : 0
 return `${(bytes / 1024 ** power).toLocaleString(undefined, {maximumFractionDigits:power ? 1 : 0})} ${units[power]}${suffix}`
}
