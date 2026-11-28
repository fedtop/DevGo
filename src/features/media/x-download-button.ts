/**
 * X 推文操作栏（回复 / 转发 / 喜欢 / 书签 / 分享）最右侧的「下载视频」按钮，只对带视频的推文显示。
 * 复制分享按钮的 DOM（图标倒过来）沿用 X 的尺寸、颜色和深浅色主题；点击下载该推文里每个视频清晰度最高的 mp4。
 */

import { t } from '@/utils/i18n'
import { getTwitterMediaKey } from '@/utils/media'
import { sendRuntimeMessage } from '@/utils/messaging'
import { getXVideoFileName, type XVideo } from './x-video'

const BUTTON_ATTR = 'data-devgo-x-download'
const VIDEO_SELECTOR = 'video, [data-testid="videoPlayer"], [data-testid="videoComponent"]'
const HOVER_COLOR = 'rgb(29, 155, 240)'
const HOVER_BG = 'rgba(29, 155, 240, 0.1)'
const OK_COLOR = 'rgb(0, 186, 124)'
const ERROR_COLOR = 'rgb(244, 33, 46)'

export interface XArticleVideos {
  /** 推文里视频封面对应的媒体 key（与 mp4 地址的 getTwitterMediaKey 一致） */
  mediaKeys: string[]
  tweetId?: string
}

/** 给定推文信息，返回可下载的视频（找不到时内部会按推文 ID 补查） */
export type XVideoResolver = (info: XArticleVideos) => Promise<XVideo[]>

function getArticleInfo(article: Element): XArticleVideos {
  const mediaKeys = [...article.querySelectorAll<HTMLVideoElement>('video')]
    .map((video) => getTwitterMediaKey(video.poster || video.currentSrc || ''))
    .filter((key): key is string => Boolean(key))

  const link = article.querySelector('a[href*="/status/"] time')?.closest('a')
  const tweetId = /\/status\/(\d+)/.exec(link?.getAttribute('href') || '')?.[1]
  const pageTweetId = /\/status\/(\d+)/.exec(window.location.pathname)?.[1]

  return { mediaKeys: [...new Set(mediaKeys)], tweetId: tweetId || pageTweetId }
}

/** 每个视频只取清晰度最高的一档 */
function pickBest(videos: XVideo[]): XVideo[] {
  const best = new Map<string, XVideo>()
  const area = (video: XVideo) => (video.width || 0) * (video.height || 0)
  videos.forEach((video) => {
    const key = getTwitterMediaKey(video.url) || video.url
    const current = best.get(key)
    if (!current || area(video) > area(current)) best.set(key, video)
  })
  return [...best.values()]
}

/** 操作栏里最右侧只包含一个按钮的那层（通常是分享按钮） */
function findShareWrapper(group: Element): Element | null {
  let node = group.lastElementChild
  while (node && node.querySelectorAll('button').length > 1) node = node.lastElementChild
  // 新版界面里分享按钮直接就是最后一个元素，不再包一层
  if (node?.matches('button')) return node.querySelector('svg') ? node : null
  return node?.querySelector('button svg') ? node : null
}

function createButton(template: Element, onClick: (button: HTMLElement) => void): HTMLElement {
  const wrapper = template.cloneNode(true) as HTMLElement
  wrapper.setAttribute(BUTTON_ATTR, '')
  const button = wrapper.matches('button') ? wrapper : wrapper.querySelector('button')!
  // 旧版界面分享按钮外面包了一层，需要留出间距；新版按钮自带内边距
  if (button !== wrapper) wrapper.style.marginLeft = '12px'
  ;[
    'id',
    'aria-expanded',
    'aria-haspopup',
    'data-testid',
    'data-slot',
    'data-engagement-action',
  ].forEach((name) => button.removeAttribute(name))
  button.setAttribute('aria-label', t('common.media.xVideo.download'))
  button.title = t('common.media.xVideo.download')

  const svg = button.querySelector('svg')!
  // 沿用 X 的分享图标，倒过来就是下载
  svg.style.transform = 'rotate(180deg)'

  const colorBox = (button.querySelector('[style*="color"]') as HTMLElement | null) || button
  const baseColor = colorBox.style.color
  const hoverBg = svg.previousElementSibling as HTMLElement | null

  let flashTimer = 0
  const paint = (color: string, background = '') => {
    colorBox.style.color = color
    svg.style.color = color
    if (hoverBg) hoverBg.style.backgroundColor = background
  }

  button.addEventListener('mouseenter', () => !flashTimer && paint(HOVER_COLOR, HOVER_BG))
  button.addEventListener('mouseleave', () => !flashTimer && paint(baseColor))
  ;(button as HTMLElement & { flash?: (color: string, title: string) => void }).flash = (
    color,
    title,
  ) => {
    window.clearTimeout(flashTimer)
    paint(color)
    button.title = title
    flashTimer = window.setTimeout(() => {
      flashTimer = 0
      paint(
        button.matches(':hover') ? HOVER_COLOR : baseColor,
        button.matches(':hover') ? HOVER_BG : '',
      )
      button.title = t('common.media.xVideo.download')
    }, 2000)
  }

  // 捕获阶段拦下：不让点击冒泡到推文（会打开详情页），也不触发 X 自己的处理
  button.addEventListener(
    'click',
    (event) => {
      event.preventDefault()
      event.stopPropagation()
      onClick(button)
    },
    true,
  )

  return wrapper
}

async function downloadArticleVideos(
  article: Element,
  button: HTMLElement & { flash?: (color: string, title: string) => void },
  resolve: XVideoResolver,
) {
  if (button.dataset.busy) return
  button.dataset.busy = '1'
  button.style.opacity = '0.5'

  try {
    const videos = pickBest(await resolve(getArticleInfo(article)))
    if (videos.length === 0) {
      button.flash?.(ERROR_COLOR, t('common.media.xVideo.notFound'))
      return
    }

    const results = await Promise.all(
      videos.map((video) =>
        sendRuntimeMessage({
          type: 'download-media-resource',
          url: video.url,
          fileName: getXVideoFileName(video),
          mime: 'video/mp4',
          saveAs: false,
        }),
      ),
    )
    const failed = results.find((result) => !result.ok)
    if (failed) {
      button.flash?.(
        ERROR_COLOR,
        t('common.media.xVideo.failed', { error: failed.error || t('common.unknownError') }),
      )
    } else {
      button.flash?.(OK_COLOR, t('common.media.xVideo.started'))
    }
  } catch (error) {
    button.flash?.(
      ERROR_COLOR,
      t('common.media.xVideo.failed', {
        error: error instanceof Error ? error.message : String(error),
      }),
    )
  } finally {
    delete button.dataset.busy
    button.style.opacity = ''
  }
}

function enhanceArticle(article: Element, resolve: XVideoResolver) {
  if (!article.querySelector(VIDEO_SELECTOR)) return

  // 推文本身的操作栏（排除引用推文等嵌套内容里的 group）
  const group = [...article.querySelectorAll('[role="group"]')].find(
    (item) =>
      item.closest('article') === article &&
      item.querySelector('[data-testid="reply"], [data-engagement-action="reply"]'),
  )
  if (!group || group.querySelector(`[${BUTTON_ATTR}]`)) return

  const template = findShareWrapper(group)
  if (!template) return

  const wrapper = createButton(template, (button) => {
    downloadArticleVideos(article, button, resolve).catch(() => undefined)
  })
  template.after(wrapper)
}

/** 在 X 页面上持续给带视频的推文加下载按钮 */
export function startXDownloadButtons(resolve: XVideoResolver) {
  let scheduled = false
  const scan = () => {
    scheduled = false
    document.querySelectorAll('article').forEach((article) => enhanceArticle(article, resolve))
  }

  new MutationObserver(() => {
    if (scheduled) return
    scheduled = true
    // 不用 requestAnimationFrame：后台标签页里它不执行
    window.setTimeout(scan, 150)
  }).observe(document.body, { childList: true, subtree: true })
  scan()
}
