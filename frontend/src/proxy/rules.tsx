import { useState } from 'react'
import { Alert, Button, Input, Modal, Select, Space, Switch } from 'antd'
import { useText } from '@/i18n'
import { importRuleScript, ruleNodes, ruleScriptExample } from './rule-script'
import { useNetworkText } from '@/i18n/network-i18n'
import type { ProxyRule, ProxyRulesInput, ProxyWorkbench } from '@/types'
export function PersonalRules({data,disabled,save}:{data:ProxyWorkbench;disabled:boolean;save:(input:ProxyRulesInput)=>Promise<ProxyWorkbench>}) {
 const net = useNetworkText()
 const text = useText()
 const [script, setScript] = useState('')
 const [invalidScript, setInvalidScript] = useState(false)
 const [draft,setDraft] = useState<ProxyRule[]>(() => structuredClone(data.rules.rules || []))
 const [base,setBase] = useState({expectedOrgRevision:data.rules.orgRevision,expectedPersonalRevision:data.rules.personalRevision})
 const [confirming,setConfirming] = useState(false)
 const nodes = ruleNodes(data)
 const [pending,setPending] = useState(false)
 const [message,setMessage] = useState('')
 const stale = base.expectedOrgRevision!==data.rules.orgRevision || base.expectedPersonalRevision!==data.rules.personalRevision
 const update = (index:number,rule:ProxyRule) => setDraft(d=>d.map((r,i)=>i===index?rule:r))
 const move = (index:number,delta:number) => setDraft(d=>{const next=[...d];[next[index],next[index+delta]]=[next[index+delta],next[index]];return next})
 async function submit() {
  setConfirming(false);setPending(true);setMessage('')
  try {const result = await save({...base,rules:draft.map((r,order)=>({...r,order}))});setBase({expectedOrgRevision:result.rules.orgRevision,expectedPersonalRevision:result.rules.personalRevision});setMessage(result.process.state === 'running' ? net.rulesSaved : net.rulesSavedInactive)}
  catch {setMessage(net.rulesSaveFailed)}
  finally {setPending(false)}
 }
 return <><p>{net.rulesOrganizationRevision} {data.rules.orgRevision} · {net.rulesPersonalRevision} {data.rules.personalRevision}</p>
 <details>
  <summary>{text.proxyRuleScript}</summary>
  <Space orientation="vertical" style={{width:'100%'}}>
   <p>{text.proxyRuleScriptHelp}</p>
   <Input.TextArea aria-label={text.proxyRuleScript} autoComplete="off" spellCheck={false}
    rows={5} maxLength={32768} placeholder={ruleScriptExample} value={script}
    onChange={event => { setScript(event.target.value); setInvalidScript(false) }} />
   {invalidScript && <Alert type="error" title={text.proxyRuleScriptInvalid} />}
   <Space wrap>
    <Button disabled={!!script} onClick={() => setScript(ruleScriptExample)}>{text.proxyRuleScriptExample}</Button>
    <Button disabled={pending || stale || !script.trim() || disabled} onClick={() => {
      const next = importRuleScript(script, draft, data)
      setInvalidScript(!next)
      if (next) {
        setDraft(next)
        setScript('')
        setMessage(text.proxyRuleScriptImported)
      }
    }}>{text.proxyRuleScriptImport}</Button>
   </Space>
  </Space>
 </details>
 {stale && <Alert type="warning" title={net.rulesRevisionsChanged} action={<Button onClick={()=>setBase({expectedOrgRevision:data.rules.orgRevision,expectedPersonalRevision:data.rules.personalRevision})}>{net.rulesAcknowledgeRevisions}</Button>}/>}
 {message && <Alert title={message} type="info"/>}
 {draft.map((r,i)=><section key={r.ruleId} style={{padding:'12px 0'}}><Space wrap>
 <Switch disabled={disabled || pending} aria-label={net.rulesEnable} checked={r.enabled} onChange={enabled=>update(i,{...r,enabled})}/>
 <Select disabled={disabled || pending} aria-label={net.rulesMatcherType} value={r.matcher.type} style={{minWidth:150}} options={['domain','domain_suffix','cidr','process_name','process_path','all'].map(value=>({value,label:value}))} onChange={type=>update(i,{...r,matcher:{type,value:type==='all'?undefined:r.matcher.value}})}/>
 {r.matcher.type!=='all' && <Input disabled={disabled || pending} aria-label={net.rulesMatcherValue} value={r.matcher.value} onChange={e=>update(i,{...r,matcher:{...r.matcher,value:e.target.value}})}/>}
 <Select disabled={disabled || pending} aria-label={net.rulesRuleAction} value={r.action.type} options={['reject','direct',...(nodes.length ? ['node'] : []),'group'].map(value=>({value,label:value}))} onChange={type=>update(i,{...r,action:{type}})}/>
 {(r.action.type==='node' || r.action.type==='group') && <Select disabled={disabled || pending} aria-label={net.rulesTarget} style={{minWidth:150}} value={r.action.targetId} options={(r.action.type==='node'?nodes.map(n=>({value:n.nodeId,label:n.label})):data.groups.map(g=>({value:g.groupId,label:g.label})))} onChange={targetId=>update(i,{...r,action:{...r.action,targetId}})}/>}
 <Button disabled={i===0 || disabled || pending} onClick={()=>move(i,-1)}>{net.rulesMoveUp}</Button><Button disabled={i===draft.length-1 || disabled || pending} onClick={()=>move(i,1)}>{net.rulesMoveDown}</Button>
 <Button danger disabled={disabled || pending} onClick={()=>setDraft(d=>d.filter((_,index)=>index!==i))}>{net.rulesDelete}</Button>
 </Space></section>)}
 <Space wrap><Button disabled={disabled || pending} onClick={()=>setDraft(d=>[...d,{ruleId:crypto.randomUUID(),source:'personal',order:d.length,enabled:true,matcher:{type:'domain',value:''},action:{type:'reject'}}])}>{net.rulesAddPersonal}</Button><Button type="primary" loading={pending} disabled={disabled || stale || pending || draft.some(r=>r.matcher.type!=='all' && !r.matcher.value?.trim() || (r.action.type==='node' || r.action.type==='group') && !r.action.targetId)} onClick={()=>data.process.state === 'running' ? setConfirming(true) : void submit()}>{net.rulesSaveAndValidate}</Button></Space>
 <Modal centered open={confirming} title={net.rulesSaveAndValidate} okText={net.rulesSaveAndValidate} cancelText={net.interceptionCancel} onCancel={()=>setConfirming(false)} onOk={()=>void submit()} okButtonProps={{disabled:disabled || stale || pending}}>{net.proxyRefreshImpact}</Modal>
 <p>{net.rulesPriorityHelp}</p></>
}
