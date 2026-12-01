import { useState } from 'react'

import { normalizeConsentHost, upsertSiteRule } from '@/features/cookie-consent/site-rules'
import Button from '@/ui/Button'
import Select from '@/ui/Select'
import Switch from '@/ui/Switch'
import { t } from '@/utils/i18n'
import {
  cookieConsentAction,
  cookieConsentEnabled,
  cookieConsentSiteRules,
  type CookieConsentAction,
  type CookieConsentSiteAction,
  type CookieConsentSiteRule,
} from '@/utils/settings'
import { useStorageItem } from '@/utils/useStorageItem'

import { Card, INPUT_CLASS, Row } from './layout'
import { ChevronDown, X } from 'lucide-react'

const getActionOptions = () => [
  { value: 'optOut', label: t('options.enhance.cookie.optOut') },
  { value: 'optIn', label: t('options.enhance.cookie.optIn') },
]

const getSiteActionOptions = () => [
  ...getActionOptions(),
  { value: 'off', label: t('options.enhance.cookie.off') },
]

/** 一条网站规则：处理方式 + 可展开的自定义选择器 */
function SiteRuleItem({
  rule,
  onChange,
  onRemove,
}: {
  rule: CookieConsentSiteRule
  onChange: (rule: CookieConsentSiteRule) => void
  onRemove: () => void
}) {
  const custom = Boolean(rule.clickSelector || rule.hideSelector)
  const [open, setOpen] = useState(custom)
  const [click, setClick] = useState(rule.clickSelector ?? '')
  const [hide, setHide] = useState(rule.hideSelector ?? '')
  const save = () => onChange({ ...rule, clickSelector: click, hideSelector: hide })

  return (
    <li className='rounded-lg border border-neutral-200'>
      <div className='flex items-center gap-2 px-3 py-2'>
        <span className='min-w-0 flex-1 truncate text-sm text-neutral-800'>{rule.host}</span>
        {custom && (
          <span className='shrink-0 rounded bg-accent-50 px-1.5 py-0.5 text-[11px] text-accent-600'>
            {t('options.enhance.cookie.customBadge')}
          </span>
        )}
        <Select
          value={rule.action}
          options={getSiteActionOptions()}
          onChange={(value) => onChange({ ...rule, action: value as CookieConsentSiteAction })}
          className='w-32'
        />
        <button
          type='button'
          aria-expanded={open}
          aria-label={t('options.enhance.cookie.custom')}
          title={t('options.enhance.cookie.custom')}
          onClick={() => setOpen(!open)}
          className='flex size-7 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-700'
        >
          <ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        <button
          type='button'
          aria-label={t('options.hostList.remove', { host: rule.host })}
          onClick={onRemove}
          className='flex size-7 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-700'
        >
          <X className='size-4' aria-hidden />
        </button>
      </div>
      {open && (
        <div className='flex flex-col gap-2 border-t border-neutral-200 px-3 py-3'>
          <p className='text-xs text-neutral-500'>{t('options.enhance.cookie.customHint')}</p>
          <label className='flex flex-col gap-1 text-xs text-neutral-600'>
            {t('options.enhance.cookie.clickSelector')}
            <input
              className={INPUT_CLASS}
              value={click}
              placeholder='#cookie-banner .reject'
              onChange={(event) => setClick(event.target.value)}
              onBlur={save}
            />
          </label>
          <label className='flex flex-col gap-1 text-xs text-neutral-600'>
            {t('options.enhance.cookie.hideSelector')}
            <input
              className={INPUT_CLASS}
              value={hide}
              placeholder='.cookie-overlay, #cookie-banner'
              onChange={(event) => setHide(event.target.value)}
              onBlur={save}
            />
          </label>
        </div>
      )}
    </li>
  )
}

/** 设置页「网页增强」：Cookie 弹窗自动处理 */
export default function CookieConsentCard() {
  const [enabled, setEnabled] = useStorageItem(cookieConsentEnabled)
  const [action, setAction] = useStorageItem(cookieConsentAction)
  const [rules, setRules] = useStorageItem(cookieConsentSiteRules)
  const [input, setInput] = useState('')

  const add = () => {
    const host = normalizeConsentHost(input)
    if (!host) return
    if (!rules.some((rule) => rule.host === host)) {
      // 新网站默认「不处理」：加规则最常见的原因是某个网站被处理坏了
      setRules(upsertSiteRule(rules, { host, action: 'off' }))
    }
    setInput('')
  }

  return (
    <Card title={t('options.enhance.cookie.title')} desc={t('options.enhance.cookie.desc')}>
      <Row label={t('options.enhance.cookie.label')} hint={t('options.enhance.cookie.hint')}>
        <Switch checked={enabled} onChange={setEnabled} />
      </Row>
      <Row label={t('options.enhance.cookie.action')} hint={t('options.enhance.cookie.actionHint')}>
        <Select
          value={action}
          options={getActionOptions()}
          onChange={(value) => setAction(value as CookieConsentAction)}
          className='w-32'
        />
      </Row>
      <div className='flex flex-col gap-2'>
        <p className='text-xs text-neutral-500'>{t('options.enhance.cookie.sites')}</p>
        <div className='flex gap-2'>
          <input
            className={INPUT_CLASS}
            value={input}
            placeholder={t('options.enhance.unlock.placeholder')}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && add()}
          />
          <Button onClick={add} className='shrink-0'>
            {t('options.hostList.add')}
          </Button>
        </div>
        {rules.length > 0 ? (
          <ul className='flex flex-col gap-2'>
            {rules.map((rule) => (
              <SiteRuleItem
                key={rule.host}
                rule={rule}
                onChange={(next) => setRules(upsertSiteRule(rules, next))}
                onRemove={() => setRules(rules.filter((item) => item.host !== rule.host))}
              />
            ))}
          </ul>
        ) : (
          <p className='text-xs text-neutral-500'>{t('options.hostList.empty')}</p>
        )}
      </div>
    </Card>
  )
}
