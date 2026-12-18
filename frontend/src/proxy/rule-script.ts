import type { ProxyRule, ProxyWorkbench } from '@/types'

export const ruleScriptExample = `function main(config) {
  config.rules.unshift("DOMAIN-SUFFIX,example.org,REJECT");
  return config;
}`

type RuleTargets = Pick<ProxyWorkbench, 'nodes' | 'groups'> & Partial<Pick<ProxyWorkbench, 'mode'>>

// Only projected nodes have a guarded rule target. Personal subscriptions use their selector.
export function ruleNodes(data: RuleTargets) {
  return data.mode === 'app_subscription' ? [] : data.nodes || []
}

// Parse literal rule edits only. Subscription code must never run in the privileged WebView.
export function importRuleScript(script: string, current: ProxyRule[], data: RuleTargets) {
  if (script.length > 32_768) return null
  const body = /^function\s+main\s*\(\s*config\s*\)\s*\{([\s\S]*?)return\s+config\s*;?\s*\}$/.exec(script.trim())?.[1]
  if (!body) return null
  const edits = body.split(/;|\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (!edits.length || current.length + edits.length > 2048) return null
  const draft = [...current]
  for (const line of edits) {
    const match = /^config\.rules\.(push|unshift)\(\s*(["'])([^"'\\]+)\2\s*\)$/.exec(line)
    if (!match) return null
    const parts = match[3].split(',').map((part) => part.trim())
    const [type, value, target] = parts
    if (parts.length !== 3 || !value || !target) return null
    const matcher = type === 'DOMAIN' ? 'domain' : type === 'DOMAIN-SUFFIX' ? 'domain_suffix'
      : type === 'IP-CIDR' || type === 'IP-CIDR6' ? 'cidr' : type === 'PROCESS-NAME' ? 'process_name' : null
    if (!matcher) return null
    let action: ProxyRule['action']
    if (target === 'DIRECT' || target === 'REJECT') {
      action = { type: target === 'DIRECT' ? 'direct' : 'reject' }
    } else {
      const groups = (data.groups || []).filter((group) => group.groupId === target || group.label === target)
      const nodes = ruleNodes(data).filter((node) => node.nodeId === target || node.label === target)
      if (groups.length + nodes.length !== 1) return null
      action = groups.length ? { type: 'group', targetId: groups[0].groupId } : { type: 'node', targetId: nodes[0].nodeId }
    }
    const rule: ProxyRule = {
      ruleId: crypto.randomUUID(), source: 'personal', order: 0, enabled: true,
      matcher: { type: matcher, value }, action,
    }
    if (match[1] === 'unshift') draft.unshift(rule)
    else draft.push(rule)
  }
  return draft.map((rule, order) => ({ ...rule, order }))
}
