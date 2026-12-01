import { createRequire } from 'node:module'

import type { AutoConsentCMPRule } from '@duckduckgo/autoconsent'
import { describe, expect, it } from 'vitest'

import { buildConsentConfig, filterFullRules } from '@/background/cookie-consent'
import {
  findSiteRule,
  normalizeConsentHost,
  resolveConsentPlan,
  upsertSiteRule,
} from '@/features/cookie-consent/site-rules'
import type { CookieConsentSiteRule } from '@/utils/settings'

const defaults = { enabled: true, action: 'optOut' as const, rules: [] as CookieConsentSiteRule[] }

describe('normalizeConsentHost', () => {
  it('keeps only the site, without protocol, path, port, www. or *.', () => {
    expect(normalizeConsentHost('https://www.Example.com:8080/a?b')).toBe('example.com')
    expect(normalizeConsentHost('*.news.example.co.uk')).toBe('news.example.co.uk')
    expect(normalizeConsentHost('  ')).toBe('')
    expect(normalizeConsentHost('http://')).toBe('')
  })
})

describe('findSiteRule', () => {
  const rules: CookieConsentSiteRule[] = [
    { host: 'example.com', action: 'off' },
    { host: 'shop.example.com', action: 'optIn' },
  ]

  it('matches the site and its subdomains, preferring the most specific rule', () => {
    expect(findSiteRule('example.com', rules)?.action).toBe('off')
    expect(findSiteRule('www.example.com', rules)?.action).toBe('off')
    expect(findSiteRule('a.shop.example.com', rules)?.action).toBe('optIn')
  })

  it('does not match look-alike domains', () => {
    expect(findSiteRule('badexample.com', rules)).toBeUndefined()
    expect(findSiteRule('example.com.evil.net', rules)).toBeUndefined()
  })
})

describe('resolveConsentPlan', () => {
  it('rejects by default and follows the global switch', () => {
    expect(resolveConsentPlan('example.com', defaults).action).toBe('optOut')
    expect(resolveConsentPlan('example.com', { ...defaults, enabled: false }).action).toBeNull()
    expect(resolveConsentPlan('', defaults).action).toBeNull()
  })

  it('lets a site rule override the default action or turn it off', () => {
    const rules: CookieConsentSiteRule[] = [
      { host: 'a.com', action: 'optIn' },
      { host: 'b.com', action: 'off' },
    ]
    expect(resolveConsentPlan('a.com', { ...defaults, rules }).action).toBe('optIn')
    expect(resolveConsentPlan('b.com', { ...defaults, rules }).action).toBeNull()
  })

  it('skips the built-in rules when the site has custom selectors', () => {
    const rules: CookieConsentSiteRule[] = [
      { host: 'c.com', action: 'optOut', clickSelector: '.ok' },
    ]
    const plan = resolveConsentPlan('www.c.com', { ...defaults, rules })
    expect(plan.action).toBeNull()
    expect(plan.rule?.clickSelector).toBe('.ok')
  })
})

describe('upsertSiteRule', () => {
  it('adds a normalized rule, updates an existing one and drops empty selectors', () => {
    let rules = upsertSiteRule([], { host: 'https://www.a.com/x', action: 'off' })
    expect(rules).toEqual([{ host: 'a.com', action: 'off' }])
    rules = upsertSiteRule(rules, {
      host: 'a.com',
      action: 'optOut',
      clickSelector: ' ',
      hideSelector: '.x',
    })
    expect(rules).toEqual([{ host: 'a.com', action: 'optOut', hideSelector: '.x' }])
    expect(upsertSiteRule(rules, { host: '', action: 'off' })).toEqual(rules)
  })
})

describe('autoconsent rules', () => {
  const require = createRequire(import.meta.url)
  const { autoconsent } = require('@duckduckgo/autoconsent/rules/rules.json') as {
    autoconsent: AutoConsentCMPRule[]
  }

  it('keeps generic rules plus the ones for this site, and only frame rules in iframes', () => {
    const generic = autoconsent.filter((rule) => !rule.runContext?.urlPattern)
    const main = filterFullRules(autoconsent, 'https://www.example.org/', true)
    expect(main.length).toBeGreaterThan(100)
    expect(main.length).toBeLessThanOrEqual(generic.length + 5)
    expect(main.every((rule) => rule.runContext?.main !== false)).toBe(true)

    const frame = filterFullRules(autoconsent, 'https://cdn.example.org/', false)
    expect(frame.length).toBeLessThan(main.length)
    expect(frame.every((rule) => rule.runContext?.frame === true)).toBe(true)
  })

  it('only uses button-text recognition when rejecting', () => {
    expect(buildConsentConfig('optOut')).toMatchObject({
      autoAction: 'optOut',
      heuristicMode: 'tier1',
    })
    expect(buildConsentConfig('optIn')).toMatchObject({ autoAction: 'optIn', heuristicMode: 'off' })
  })
})
