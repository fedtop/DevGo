/**
 * Cookie 弹窗自动处理（默认拒绝，只保留必要 Cookie；可在设置里改成接受，或按网站关闭 / 自定义）。
 *
 * 内置规则由 @duckduckgo/autoconsent 执行：它在这里识别弹窗、点按钮，规则与配置由后台按网站下发
 * （见 background/cookie-consent.ts）。网站配置了自定义选择器时只执行自定义规则。
 */
import AutoConsent from '@duckduckgo/autoconsent'
import type { BackgroundMessage, ContentScriptMessage } from '@duckduckgo/autoconsent'

import { resolveConsentPlan } from '@/features/cookie-consent/site-rules'
import { sendRuntimeMessage } from '@/utils/messaging'
import {
  cookieConsentAction,
  cookieConsentEnabled,
  cookieConsentSiteRules,
  type CookieConsentSiteRule,
} from '@/utils/settings'

/** 后台不需要的消息：report 每次状态变化都会发，转发只会频繁唤醒后台 */
const IGNORED_MESSAGES = new Set<ContentScriptMessage['type']>(['report', 'visualDelay'])

/** 自定义点击：等按钮出现的最长时间 */
const CUSTOM_CLICK_TIMEOUT_MS = 15_000

function runAutoConsent() {
  // 先声明再赋值：init 的响应可能在构造函数返回前就到达
  let consent: AutoConsent | null = null
  const pending: BackgroundMessage[] = []
  const deliver = (response: BackgroundMessage | null) => {
    if (!response) return
    if (consent) void consent.receiveMessageCallback(response)
    else pending.push(response)
  }
  consent = new AutoConsent(async (message) => {
    if (IGNORED_MESSAGES.has(message.type)) return
    deliver(await sendRuntimeMessage({ type: 'cookie-consent', message }).catch(() => null))
  })
  pending.splice(0).forEach(deliver)
}

function isVisible(element: Element): boolean {
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== 'hidden'
}

/** 选择器写错时 querySelector 会抛错，当作没找到 */
function queryVisible(selector: string): HTMLElement | null {
  try {
    return [...document.querySelectorAll<HTMLElement>(selector)].find(isVisible) ?? null
  } catch {
    return null
  }
}

function applyCustomRule(rule: CookieConsentSiteRule) {
  const hide = rule.hideSelector?.trim()
  if (hide) {
    const style = document.createElement('style')
    style.textContent = `${hide} { display: none !important; }`
    // 选择器无效时整条样式不生效，不影响网页
    ;(document.head ?? document.documentElement).append(style)
  }

  const click = rule.clickSelector?.trim()
  if (!click) return
  const tryClick = () => {
    const button = queryVisible(click)
    if (!button) return false
    button.click()
    return true
  }
  if (tryClick()) return
  const observer = new MutationObserver(() => {
    if (tryClick()) stop()
  })
  const timer = setTimeout(() => stop(), CUSTOM_CLICK_TIMEOUT_MS)
  const stop = () => {
    observer.disconnect()
    clearTimeout(timer)
  }
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class', 'hidden'],
  })
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  allFrames: true,
  runAt: 'document_start',
  async main() {
    // iframe 里的弹窗（常见于 Sourcepoint 等）跟随所在网页的网站设置
    let hostname = location.hostname
    try {
      hostname = window.top?.location.hostname || hostname
    } catch {
      // 跨域 iframe 读不到顶层地址：后台在 init 时按标签页地址再判断一次
    }
    const [enabled, action, rules] = await Promise.all([
      cookieConsentEnabled.getValue(),
      cookieConsentAction.getValue(),
      cookieConsentSiteRules.getValue(),
    ])
    const plan = resolveConsentPlan(hostname, { enabled, action, rules })
    if (plan.action) runAutoConsent()
    else if (plan.rule && plan.rule.action !== 'off' && window === window.top) {
      applyCustomRule(plan.rule)
    }
  },
})
