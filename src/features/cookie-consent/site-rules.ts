/**
 * Cookie 弹窗处理：按网站决定怎么处理（内容脚本、后台与设置页共用的纯逻辑）。
 */
import type { CookieConsentAction, CookieConsentSiteRule } from '@/utils/settings'

/** 归一化用户输入的网站：去掉协议、路径、端口和开头的 `*.`、`www.`，转小写；无法解析时返回空串 */
export function normalizeConsentHost(input: string): string {
  const raw = input.trim().toLowerCase().replace(/^\*\./, '')
  if (!raw) return ''
  try {
    const { hostname } = new URL(raw.includes('://') ? raw : `https://${raw}`)
    return hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** hostname 是否属于规则的网站（同域或子域） */
export function hostMatches(hostname: string, host: string): boolean {
  const target = hostname.toLowerCase()
  return target === host || target.endsWith(`.${host}`)
}

/** 找出作用于 hostname 的规则；多条都匹配时取最具体（域名最长）的一条 */
export function findSiteRule(
  hostname: string,
  rules: readonly CookieConsentSiteRule[],
): CookieConsentSiteRule | undefined {
  let best: CookieConsentSiteRule | undefined
  for (const rule of rules) {
    if (!rule.host || !hostMatches(hostname, rule.host)) continue
    if (!best || rule.host.length > best.host.length) best = rule
  }
  return best
}

/** 规则是否配置了自定义选择器（配置了就不再运行内置规则） */
export function hasCustomSelectors(rule: CookieConsentSiteRule | undefined): boolean {
  return Boolean(rule?.clickSelector?.trim() || rule?.hideSelector?.trim())
}

export interface ConsentPlan {
  /** 内置规则要执行的动作；null 为不运行内置规则 */
  action: CookieConsentAction | null
  /** 命中的网站规则（含自定义选择器） */
  rule?: CookieConsentSiteRule
}

/** 结合全局开关、默认动作与网站规则，决定这个网站怎么处理 */
export function resolveConsentPlan(
  hostname: string,
  settings: {
    enabled: boolean
    action: CookieConsentAction
    rules: readonly CookieConsentSiteRule[]
  },
): ConsentPlan {
  if (!settings.enabled || !hostname) return { action: null }
  const rule = findSiteRule(hostname, settings.rules)
  if (!rule) return { action: settings.action }
  if (rule.action === 'off') return { action: null, rule }
  if (hasCustomSelectors(rule)) return { action: null, rule }
  return { action: rule.action, rule }
}

/** 更新（或新增）某个网站的规则，返回新列表；host 无效时原样返回 */
export function upsertSiteRule(
  rules: readonly CookieConsentSiteRule[],
  next: CookieConsentSiteRule,
): CookieConsentSiteRule[] {
  const host = normalizeConsentHost(next.host)
  if (!host) return [...rules]
  const rule: CookieConsentSiteRule = { ...next, host }
  if (!rule.clickSelector?.trim()) delete rule.clickSelector
  if (!rule.hideSelector?.trim()) delete rule.hideSelector
  const index = rules.findIndex((item) => item.host === host)
  if (index < 0) return [...rules, rule]
  return rules.map((item, i) => (i === index ? rule : item))
}
