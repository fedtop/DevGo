/**
 * Cookie 弹窗自动处理的后台部分（规则库：@duckduckgo/autoconsent，MPL-2.0，原样作为依赖使用）。
 *
 * 内容脚本里的 AutoConsent 通过 runtime 消息 `cookie-consent` 转发它的消息：
 * - init：按网站设置决定动作，返回过滤后的规则与配置；
 * - eval：部分规则要在网页主环境里调用 CMP 的接口，这里只执行库自带的固定片段（不执行任意代码）；
 * - popupFound / optOutResult / autoconsentDone 等：记下本标签页的处理结果，供 popup 显示。
 */
import { evalSnippets, filterCompactRules } from '@duckduckgo/autoconsent'
import type {
  AutoConsentCMPRule,
  BackgroundMessage,
  Config,
  ContentScriptMessage,
  IndexedCMPRuleset,
  RuleBundle,
} from '@duckduckgo/autoconsent'

import { resolveConsentPlan } from '@/features/cookie-consent/site-rules'
import type { CookieConsentStatus } from '@/utils/messaging'
import {
  cookieConsentAction,
  cookieConsentEnabled,
  cookieConsentSiteRules,
  type CookieConsentAction,
} from '@/utils/settings'

/** 规则文件由 wxt.config.ts 的 build:publicAssets 钩子从依赖包复制到产物 */
const compactRulesUrl = '/autoconsent/compact-rules.json'
const fullRulesUrl = '/autoconsent/rules.json'

let compactRules: Promise<IndexedCMPRuleset> | null = null
let fullRules: Promise<AutoConsentCMPRule[]> | null = null

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(browser.runtime.getURL(url as '/'))
  if (!res.ok) throw new Error(`load ${url}: ${res.status}`)
  return (await res.json()) as T
}

/** 拒绝用精简规则（体积小一半）；精简格式不含「接受」步骤，接受时用完整规则 */
function loadCompactRules() {
  compactRules ??= fetchJson<IndexedCMPRuleset>(compactRulesUrl).catch((error: unknown) => {
    compactRules = null
    throw error
  })
  return compactRules
}

function loadFullRules() {
  fullRules ??= fetchJson<{ autoconsent: AutoConsentCMPRule[] }>(fullRulesUrl).then(
    (data) => data.autoconsent,
    (error: unknown) => {
      fullRules = null
      throw error
    },
  )
  return fullRules
}

/** 与库里 filterCompactRules 同样的取舍：通用规则 + 匹配当前网址的规则，iframe 只要 frame 规则 */
export function filterFullRules(
  rules: readonly AutoConsentCMPRule[],
  url: string,
  mainFrame: boolean,
): AutoConsentCMPRule[] {
  return rules.filter((rule) => {
    const context = rule.runContext ?? {}
    if (mainFrame ? context.main === false : context.frame !== true) return false
    return !context.urlPattern || new RegExp(context.urlPattern).test(url)
  })
}

async function rulesFor(action: CookieConsentAction, url: string, mainFrame: boolean) {
  const bundle: RuleBundle =
    action === 'optIn'
      ? { autoconsent: filterFullRules(await loadFullRules(), url, mainFrame) }
      : {
          autoconsent: [],
          compact: filterCompactRules(await loadCompactRules(), { url, mainFrame }),
        }
  return bundle
}

export function buildConsentConfig(action: CookieConsentAction): Partial<Config> {
  return {
    enabled: true,
    autoAction: action,
    enablePrehide: true,
    enableCosmeticRules: true,
    enableGeneratedRules: true,
    // 未收录的网站：按按钮文字识别弹窗，只点「拒绝」或「知道了」这类按钮；接受模式不做识别
    enableHeuristicDetection: action === 'optOut',
    heuristicMode: action === 'optOut' ? 'tier1' : 'off',
    enablePopupMutationObserver: true,
    logs: {
      lifecycle: false,
      rulesteps: false,
      detectionsteps: false,
      evals: false,
      errors: false,
      messages: false,
      waits: false,
    },
  }
}

/* ------------------------------ 本标签页的结果 ------------------------------ */

const statusKey = (tabId: number) => `session:cookieConsent:${tabId}` as const

async function setStatus(tabId: number | undefined, status: CookieConsentStatus) {
  if (tabId === undefined) return
  await storage.setItem(statusKey(tabId), status)
}

/** popup 查询当前标签页的处理结果 */
export async function getCookieConsentStatus(tabId: number): Promise<CookieConsentStatus | null> {
  return storage.getItem<CookieConsentStatus>(statusKey(tabId))
}

export function registerCookieConsentListeners() {
  browser.tabs.onRemoved.addListener((tabId) => void storage.removeItem(statusKey(tabId)))
}

/* --------------------------------- 消息 --------------------------------- */

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

async function evalSnippet(
  tabId: number | undefined,
  frameId: number,
  snippetId: string | undefined,
): Promise<unknown> {
  const func = snippetId ? evalSnippets[snippetId as keyof typeof evalSnippets] : undefined
  // 没有对应的固定片段（旧式字符串代码）一律不执行，按失败处理
  if (tabId === undefined || !func) return false
  const [result] = await browser.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    world: 'MAIN',
    func: func as () => unknown,
  })
  return result?.result ?? false
}

/** 按顶层页面的网站决定（iframe 里的 CMP 也跟随所在网页的设置） */
async function planFor(sender: Browser.runtime.MessageSender) {
  const [enabled, action, rules] = await Promise.all([
    cookieConsentEnabled.getValue(),
    cookieConsentAction.getValue(),
    cookieConsentSiteRules.getValue(),
  ])
  return resolveConsentPlan(hostnameOf(sender.tab?.url || sender.url || ''), {
    enabled,
    action,
    rules,
  })
}

export async function handleCookieConsentMessage(
  message: ContentScriptMessage,
  sender: Browser.runtime.MessageSender,
): Promise<BackgroundMessage | null> {
  const tabId = sender.tab?.id
  const frameId = sender.frameId ?? 0
  const url = sender.url ?? ''

  switch (message.type) {
    case 'init': {
      const plan = await planFor(sender)
      if (!plan.action) {
        return {
          type: 'initResp',
          rules: { autoconsent: [] },
          config: { ...buildConsentConfig('optOut'), enabled: false } as Config,
        }
      }
      return {
        type: 'initResp',
        rules: await rulesFor(plan.action, url, frameId === 0),
        config: buildConsentConfig(plan.action) as Config,
      }
    }
    case 'eval':
      return {
        type: 'evalResp',
        id: message.id,
        result: await evalSnippet(tabId, frameId, message.snippetId).catch(() => false),
      }
    case 'optOutResult':
    case 'optInResult':
      if (!message.result) {
        await setStatus(tabId, {
          cmp: message.cmp,
          state: 'failed',
          action: message.type === 'optInResult' ? 'optIn' : 'optOut',
          url: sender.tab?.url ?? url,
        })
      }
      return null
    case 'autoconsentDone': {
      const plan = await planFor(sender)
      await setStatus(tabId, {
        cmp: message.cmp,
        state: message.isCosmetic ? 'hidden' : 'done',
        action: plan.action ?? 'optOut',
        url: sender.tab?.url ?? url,
      })
      return null
    }
    default:
      return null
  }
}
