import { collectPageMediaResources } from '@/features/media/collect-dom'
import {
  findVideoTweetIds,
  getXVideoKey,
  isXHost,
  isXVideoUrl,
  sortXVideos,
  X_VIDEO_MESSAGE,
  X_VIDEO_REQUEST,
  xVideoToCandidate,
  type XVideo,
} from '@/features/media/x-video'
import { hasExtensionRuntime } from '@/utils/content-settings'
import { sendRuntimeMessage, type MediaResourceCandidate, type TabMessage } from '@/utils/messaging'

/** X 页面：接收 MAIN world 钩子解析出的推文视频 mp4 */
function startXVideoCollector() {
  const videos = new Map<string, XVideo>()
  const lookedUp = new Set<string>()

  window.addEventListener('message', (event) => {
    if (event.source !== window) return
    const items: unknown = event.data?.[X_VIDEO_MESSAGE]
    if (!Array.isArray(items)) return
    items.forEach((item: XVideo) => {
      if (isXVideoUrl(item?.url)) videos.set(getXVideoKey(item.url), item)
    })
  })
  window.postMessage({ [X_VIDEO_REQUEST]: true }, window.location.origin)

  /** 接口数据里没拿到的带视频推文，按推文 ID 让后台查一次公开嵌入接口 */
  const lookupMissing = async () => {
    const known = new Set([...videos.values()].map((video) => video.tweetId))
    const missing = findVideoTweetIds()
      .filter((id) => !known.has(id) && !lookedUp.has(id))
      .slice(0, 10)
    if (missing.length === 0) return
    missing.forEach((id) => lookedUp.add(id))

    try {
      const found = await sendRuntimeMessage({ type: 'x-video-lookup', tweetIds: missing })
      found.forEach((video) => {
        const key = getXVideoKey(video.url)
        if (isXVideoUrl(video.url) && !videos.has(key)) videos.set(key, video)
      })
    } catch (error) {
      console.warn('[DevGo] X video lookup failed:', error)
    }
  }

  return async (): Promise<MediaResourceCandidate[]> => {
    await lookupMissing()
    return sortXVideos([...videos.values()]).map((video) =>
      xVideoToCandidate(video, window.location.href),
    )
  }
}

/** 媒体资源采集：响应 popup「资源」面板的 DOM 扫描请求 */
export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main() {
    if (!hasExtensionRuntime()) return

    const collectXVideos =
      window.top === window && isXHost(window.location.hostname) ? startXVideoCollector() : null

    browser.runtime.onMessage.addListener((message: TabMessage, _sender, sendResponse) => {
      if (message?.type !== 'collect-media-resources') return undefined
      if (!collectXVideos) {
        sendResponse(collectPageMediaResources())
        return undefined
      }

      collectXVideos()
        .catch(() => [])
        .then((xVideos) => sendResponse([...xVideos, ...collectPageMediaResources()]))
      return true
    })
  },
})
