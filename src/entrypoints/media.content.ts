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
import {
  startXDownloadButtons,
  type XArticleVideos,
  type XVideoResolver,
} from '@/features/media/x-download-button'
import { hasExtensionRuntime } from '@/utils/content-settings'
import { initI18n } from '@/utils/i18n'
import { getTwitterMediaKey } from '@/utils/media'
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

  const lookup = async (tweetIds: string[]) => {
    const ids = tweetIds.filter((id) => !lookedUp.has(id)).slice(0, 10)
    if (ids.length === 0) return
    ids.forEach((id) => lookedUp.add(id))

    try {
      const found = await sendRuntimeMessage({ type: 'x-video-lookup', tweetIds: ids })
      found.forEach((video) => {
        const key = getXVideoKey(video.url)
        if (isXVideoUrl(video.url) && !videos.has(key)) videos.set(key, video)
      })
    } catch (error) {
      console.warn('[DevGo] X video lookup failed:', error)
    }
  }

  /** 接口数据里没拿到的带视频推文，按推文 ID 让后台查一次公开嵌入接口 */
  const lookupMissing = () => {
    const known = new Set([...videos.values()].map((video) => video.tweetId))
    return lookup(findVideoTweetIds().filter((id) => !known.has(id)))
  }

  /** 操作栏下载按钮：先按视频封面的媒体 key 匹配，再按推文 ID，都没有就补查一次 */
  const match = ({ mediaKeys, tweetId }: XArticleVideos) => {
    const all = [...videos.values()]
    const byKey = all.filter((video) => mediaKeys.includes(getTwitterMediaKey(video.url) || ''))
    if (byKey.length > 0) return byKey
    return tweetId ? all.filter((video) => video.tweetId === tweetId) : []
  }
  const resolve: XVideoResolver = async (info) => {
    const found = match(info)
    if (found.length > 0 || !info.tweetId) return found
    await lookup([info.tweetId])
    return match(info)
  }

  const collect = async (): Promise<MediaResourceCandidate[]> => {
    await lookupMissing()
    return sortXVideos([...videos.values()]).map((video) =>
      xVideoToCandidate(video, window.location.href),
    )
  }

  return { collect, resolve }
}

/** 媒体资源采集：响应 popup「资源」面板的 DOM 扫描请求 */
export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main() {
    if (!hasExtensionRuntime()) return

    const xVideos =
      window.top === window && isXHost(window.location.hostname) ? startXVideoCollector() : null
    if (xVideos) {
      initI18n()
        .then(() => startXDownloadButtons(xVideos.resolve))
        .catch((error) => console.warn('[DevGo] X download button failed:', error))
    }

    browser.runtime.onMessage.addListener((message: TabMessage, _sender, sendResponse) => {
      if (message?.type !== 'collect-media-resources') return undefined
      if (!xVideos) {
        sendResponse(collectPageMediaResources())
        return undefined
      }

      xVideos
        .collect()
        .catch(() => [])
        .then((items) => sendResponse([...items, ...collectPageMediaResources()]))
      return true
    })
  },
})
