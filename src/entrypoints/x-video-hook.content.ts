import {
  extractXVideos,
  getXVideoKey,
  X_VIDEO_MESSAGE,
  X_VIDEO_REQUEST,
  type XVideo,
} from '@/features/media/x-video'

/**
 * X 视频钩子（MAIN world）：读取 X 页面自己的接口返回，取出推文视频的完整 mp4 地址，
 * 通过 window 消息交给内容脚本（media.content.ts）。只在本地解析，不发出任何请求，不改动响应。
 */
export default defineContentScript({
  matches: ['*://x.com/*', '*://*.x.com/*', '*://twitter.com/*', '*://*.twitter.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    const flag = '__devgoXVideoHook'
    const scope = window as unknown as Record<string, unknown>
    if (scope[flag]) return
    scope[flag] = true

    const videos = new Map<string, XVideo>()

    const post = (items: XVideo[]) => {
      if (items.length > 0) window.postMessage({ [X_VIDEO_MESSAGE]: items }, window.location.origin)
    }

    const isApiUrl = (url: string) => /\/i\/api\/(?:graphql|\d|1\.1)\//.test(url)

    const handleText = (text: string) => {
      if (!text.includes('video_info')) return
      try {
        const fresh = extractXVideos(JSON.parse(text)).filter(
          (video) => !videos.has(getXVideoKey(video.url)),
        )
        fresh.forEach((video) => videos.set(getXVideoKey(video.url), video))
        post(fresh)
      } catch {
        // 不是 JSON，忽略
      }
    }

    const originalFetch = window.fetch
    window.fetch = function devgoFetch(this: unknown, ...args: Parameters<typeof fetch>) {
      const promise = originalFetch.apply(this, args)
      try {
        const input = args[0]
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (isApiUrl(url)) {
          promise
            .then((response) => response.clone().text())
            .then(handleText)
            .catch(() => undefined)
        }
      } catch {
        // 不影响页面请求
      }
      return promise
    } as typeof fetch

    const originalOpen = XMLHttpRequest.prototype.open
    XMLHttpRequest.prototype.open = function devgoOpen(
      this: XMLHttpRequest,
      ...args: Parameters<XMLHttpRequest['open']>
    ) {
      try {
        const url = String(args[1])
        if (isApiUrl(url)) {
          this.addEventListener('load', () => {
            try {
              if (this.responseType === '' || this.responseType === 'text') {
                handleText(this.responseText)
              } else if (this.responseType === 'json' && this.response) {
                handleText(JSON.stringify(this.response))
              }
            } catch {
              // 忽略
            }
          })
        }
      } catch {
        // 不影响页面请求
      }
      return originalOpen.apply(this, args as Parameters<XMLHttpRequest['open']>)
    } as XMLHttpRequest['open']

    // 内容脚本晚于钩子加载（document_idle），加载后来要一次已解析的全部视频
    window.addEventListener('message', (event) => {
      if (event.source !== window || !event.data?.[X_VIDEO_REQUEST]) return
      post([...videos.values()])
    })
  },
})
