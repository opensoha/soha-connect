import { expect, it } from 'vitest'
import { importRuleScript, ruleScriptExample } from './rule-script'

const data = { nodes: [{ nodeId: 'a', label: 'Office' }], groups: [] }
it('merges literal global rule edits in order without replacing existing drafts', () => {
  const current = importRuleScript(ruleScriptExample, [], data)!
  const merged = importRuleScript(`function main(config) {
    config.rules.push("DOMAIN,dev.example,Office");
    config.rules.unshift('IP-CIDR,192.0.2.0/24,DIRECT');
    return config;
  }`, current, data)!
  expect(merged.map((rule) => rule.action)).toEqual([{ type: 'direct' }, { type: 'reject' }, { type: 'node', targetId: 'a' }])
  expect(merged.map((rule) => rule.order)).toEqual([0, 1, 2])
  expect(current).toHaveLength(1)
  expect(current[0].order).toBe(0)
})
it('rejects unsupported code and missing or ambiguous targets without partial import', () => {
  for (const edit of ['config.tun = true', 'fetch("https://example.org")', 'config.rules.push("DOMAIN,x,unknown")']) {
    expect(importRuleScript(ruleScriptExample.replace('return config;', edit + '; return config;'), [], data)).toBeNull()
  }
  expect(importRuleScript(ruleScriptExample.replace('REJECT', 'Office'), [], {
    nodes: [...data.nodes, { nodeId: 'b', label: 'Office' }], groups: [],
  })).toBeNull()
})
