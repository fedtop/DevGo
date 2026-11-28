import { describe, expect, it } from 'vitest'

import {
  buildNetworkPacScript,
  normalizeBypassList,
  normalizeProxyList,
  parseNetworkRuleList,
} from '@/utils/network'
import type { NetworkProxyProfile } from '@/utils/settings'

const profile: NetworkProxyProfile = {
  scheme: 'http',
  host: '127.0.0.1',
  port: 7890,
  bypassList: ['<local>', 'internal.example.com', '10.8.0.0/16'],
}

/** 把生成的 PAC 脚本当成浏览器那样执行，返回 FindProxyForURL */
function loadPac(script: string): (url: string) => string {
  const find = new Function(`${script}\nreturn FindProxyForURL`)() as (
    url: string,
    host: string,
  ) => string
  return (url) => find(url, new URL(url).hostname)
}

describe('normalizeBypassList', () => {
  it('规范化网址、端口、前导点和引号，去重并丢弃无法识别的输入', () => {
    expect(
      normalizeBypassList([
        'https://Example.com:8443/path',
        '.corp.local',
        '"<local>"',
        '192.168.0.0/16',
        '*.dev.test',
        'example.com',
        'has space',
        '',
      ]),
    ).toEqual(['example.com', '*.corp.local', '<local>', '192.168.0.0/16', '*.dev.test'])
  })

  it('支持换行或逗号分隔的文本', () => {
    expect(normalizeBypassList('a.com, b.com\nc.com')).toEqual(['a.com', 'b.com', 'c.com'])
  })

  it('自定义代理列表不保留 <local> 和 CIDR', () => {
    expect(normalizeProxyList(['<local>', '10.0.0.0/8', 'openai.com'])).toEqual(['openai.com'])
  })
})

describe('parseNetworkRuleList', () => {
  it('解析 AutoProxy 规则：域名、例外、前缀、正则、关键字，跳过注释', () => {
    const parsed = parseNetworkRuleList(
      [
        '[AutoProxy 0.2.9]',
        '! 注释',
        '||google.com',
        '@@||cn.example.com',
        '|https://raw.example.org/',
        '/^https?:\\/\\/[^/]+\\.blogspot\\.com/',
        'twimg',
        '',
      ].join('\n'),
    )
    expect(parsed.proxyRules).toEqual(
      expect.arrayContaining([
        { action: 'proxy', kind: 'host-suffix', pattern: 'google.com' },
        { action: 'proxy', kind: 'url-prefix', pattern: 'https://raw.example.org/' },
        expect.objectContaining({ action: 'proxy', kind: 'regex' }),
      ]),
    )
    expect(parsed.directRules).toEqual([
      { action: 'direct', kind: 'host-suffix', pattern: 'cn.example.com' },
    ])
  })

  it('自动识别 Base64 编码的 gfwlist', () => {
    const text = btoa('[AutoProxy 0.2.9]\n||google.com\n||youtube.com\n')
    expect(parseNetworkRuleList(text).proxyRules.map((rule) => rule.pattern)).toEqual([
      'google.com',
      'youtube.com',
    ])
  })
})

describe('buildNetworkPacScript', () => {
  const rules = '||google.com\n@@||cn.google.com\n'
  const find = loadPac(buildNetworkPacScript(profile, rules, { proxyList: ['openai.com'] }).data)

  it('命中规则列表走代理，@@ 例外直连', () => {
    expect(find('https://www.google.com/')).toBe('PROXY 127.0.0.1:7890')
    expect(find('https://cn.google.com/')).toBe('DIRECT')
  })

  it('自定义代理列表匹配自身和子域名', () => {
    expect(find('https://openai.com/')).toBe('PROXY 127.0.0.1:7890')
    expect(find('https://api.openai.com/v1')).toBe('PROXY 127.0.0.1:7890')
    expect(find('https://notopenai.com/')).toBe('DIRECT')
  })

  it('本地地址、绕过列表和 CIDR 直连', () => {
    expect(find('http://localhost:3000/')).toBe('DIRECT')
    expect(find('http://192.168.1.2/')).toBe('DIRECT')
    expect(find('http://10.8.3.4/')).toBe('DIRECT')
    expect(find('https://a.internal.example.com/')).toBe('DIRECT')
  })

  it('未命中时默认直连；默认代理时 .cn 仍直连', () => {
    expect(find('https://example.org/')).toBe('DIRECT')
    const proxyAll = loadPac(buildNetworkPacScript(profile, '', { defaultAction: 'proxy' }).data)
    expect(proxyAll('https://example.org/')).toBe('PROXY 127.0.0.1:7890')
    expect(proxyAll('https://www.gov.cn/')).toBe('DIRECT')
  })

  it('SOCKS5 代理生成对应指令', () => {
    const socks = loadPac(buildNetworkPacScript({ ...profile, scheme: 'socks5' }, rules).data)
    expect(socks('https://google.com/')).toBe('SOCKS5 127.0.0.1:7890')
  })
})
