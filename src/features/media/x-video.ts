/**
 * X（Twitter）视频：X 播放时用的是音视频分离的 HLS 分片，嗅探到的单个文件都不能直接看。
 * 推文数据里自带合好音画的 mp4（多档清晰度），这里从 X 的接口返回 / 公开嵌入接口里把它们取出来。
 */

import type { MediaResourceCandidate } from '@/utils/messaging'

/** 一条推文视频的一档 mp4 */
export interface XVideo {
  url: string
  tweetId?: string
  user?: string
  thumbnailUrl?: string
  width?: number
  height?: number
  bitrate?: number
}

/** MAIN world 钩子与内容脚本之间的 window 消息标记 */
export const X_VIDEO_MESSAGE = '__devgoXVideo'
export const X_VIDEO_REQUEST = '__devgoXVideoRequest'

const MAX_WALK_NODES = 20000

export function isXHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return ['x.com', 'twitter.com'].some((item) => host === item || host.endsWith(`.${item}`))
}

/** 只接受 X 视频 CDN 上的 mp4，防止页面伪造消息塞进其他地址 */
export function isXVideoUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      url.hostname === 'video.twimg.com' &&
      /\.mp4$/i.test(url.pathname)
    )
  } catch {
    return false
  }
}

/** 同一档 mp4 在不同接口里可能带不同的 ?tag= 参数，按路径去重 */
export function getXVideoKey(url: string): string {
  try {
    const parsed = new URL(url)
    return parsed.origin + parsed.pathname
  } catch {
    return url
  }
}

/** 每条推文的视频按清晰度从高到低排，资源列表里最清晰的在前 */
export function sortXVideos(videos: XVideo[]): XVideo[] {
  const groups = new Map<string, XVideo[]>()
  videos.forEach((video) => {
    const key = video.tweetId || video.url
    groups.set(key, [...(groups.get(key) || []), video])
  })
  const area = (video: XVideo) => (video.width || 0) * (video.height || 0)
  return [...groups.values()].flatMap((group) => group.sort((a, b) => area(b) - area(a)))
}

function parseSize(url: string): { width?: number; height?: number } {
  const match = /\/(\d{2,5})x(\d{2,5})\//.exec(url)
  return match ? { width: Number(match[1]), height: Number(match[2]) } : {}
}

/** expanded_url 形如 https://x.com/<user>/status/<id>/video/1 */
function parseStatusUrl(value: unknown): { user?: string; tweetId?: string } {
  if (typeof value !== 'string') return {}
  const match = /\/([A-Za-z0-9_]{1,30})\/status\/(\d+)/.exec(value)
  return match ? { user: match[1], tweetId: match[2] } : {}
}

interface RawVariant {
  url?: unknown
  src?: unknown
  content_type?: unknown
  type?: unknown
  bitrate?: unknown
}

interface RawMedia {
  video_info?: { variants?: RawVariant[] }
  media_url_https?: unknown
  expanded_url?: unknown
}

function readMedia(media: RawMedia, fallback: { tweetId?: string; user?: string }): XVideo[] {
  const variants = media.video_info?.variants
  if (!Array.isArray(variants)) return []

  const status = parseStatusUrl(media.expanded_url)
  const tweetId = status.tweetId || fallback.tweetId
  const user = status.user || fallback.user
  const thumbnailUrl = typeof media.media_url_https === 'string' ? media.media_url_https : undefined

  return variants.flatMap((variant) => {
    const url = variant.url ?? variant.src
    const type = variant.content_type ?? variant.type
    if (type !== 'video/mp4' || !isXVideoUrl(url)) return []

    return [
      {
        url,
        tweetId,
        user,
        thumbnailUrl,
        bitrate: typeof variant.bitrate === 'number' ? variant.bitrate : undefined,
        ...parseSize(url),
      },
    ]
  })
}

/** 从任意 X 接口返回（GraphQL 时间线 / 推文详情 / 公开嵌入接口）里找出所有视频的 mp4 */
export function extractXVideos(data: unknown, fallback: { tweetId?: string } = {}): XVideo[] {
  const result = new Map<string, XVideo>()
  const stack: unknown[] = [data]
  let visited = 0

  while (stack.length > 0 && visited < MAX_WALK_NODES) {
    const node = stack.pop()
    visited += 1
    if (!node || typeof node !== 'object') continue

    if (Array.isArray(node)) {
      node.forEach((item) => stack.push(item))
      continue
    }

    const record = node as Record<string, unknown>
    if (record.video_info && typeof record.video_info === 'object') {
      readMedia(record as RawMedia, fallback).forEach((video) => {
        const key = getXVideoKey(video.url)
        if (!result.has(key)) result.set(key, video)
      })
      continue
    }

    Object.values(record).forEach((value) => {
      if (value && typeof value === 'object') stack.push(value)
    })
  }

  return [...result.values()]
}

/** X 公开嵌入接口（cdn.syndication.twimg.com）要求的 token，算法与官方嵌入组件一致 */
export function getSyndicationToken(tweetId: string): string {
  return ((Number(tweetId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '')
}

export function getSyndicationUrl(tweetId: string): string {
  const url = new URL('https://cdn.syndication.twimg.com/tweet-result')
  url.searchParams.set('id', tweetId)
  url.searchParams.set('token', getSyndicationToken(tweetId))
  return url.href
}

export function getXVideoFileName(video: XVideo): string {
  // 竖屏视频按短边标清晰度（720x1280 → 720p），和播放器里的叫法一致
  const short = video.width && video.height ? Math.min(video.width, video.height) : undefined
  const parts = ['X', video.user, video.tweetId, short ? `${short}p` : '']
  return `${parts.filter(Boolean).join('_')}.mp4`
}

export function xVideoToCandidate(video: XVideo, pageUrl: string): MediaResourceCandidate {
  const now = Date.now()
  return {
    url: video.url,
    kind: 'video',
    source: 'dom',
    pageUrl,
    mime: 'video/mp4',
    extension: 'mp4',
    fileName: getXVideoFileName(video),
    thumbnailUrl: video.thumbnailUrl,
    width: video.width,
    height: video.height,
    firstSeen: now,
    lastSeen: now,
  }
}

/** 页面上带视频的推文 ID（用于接口数据没拿到时按 ID 补查） */
export function findVideoTweetIds(root: ParentNode = document): string[] {
  const ids = new Set<string>()

  root.querySelectorAll('article').forEach((article) => {
    if (
      !article.querySelector('video, [data-testid="videoPlayer"], [data-testid="videoComponent"]')
    )
      return
    const link = article.querySelector<HTMLAnchorElement>('a[href*="/status/"] time')?.closest('a')
    const id = parseStatusUrl(link?.href).tweetId
    if (id) ids.add(id)
  })

  if (ids.size === 0 && document.querySelector('video')) {
    const id = parseStatusUrl(window.location.href).tweetId
    if (id) ids.add(id)
  }

  return [...ids]
}
