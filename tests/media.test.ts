import { describe, expect, it } from 'vitest'

import {
  buildMediaFileName,
  getMediaDeliveryType,
  getTwitterMediaKey,
  inferMediaKind,
  isDirectDownloadableMediaUrl,
} from '@/utils/media'

describe('inferMediaKind', () => {
  it.each([
    [{ url: 'https://a.com/p.jpg' }, 'image'],
    [{ url: 'https://a.com/p', mime: 'image/webp' }, 'image'],
    [{ url: 'https://a.com/v.mp4' }, 'video'],
    [{ url: 'https://a.com/v.webm' }, 'video'],
    [{ url: 'https://a.com/live.m3u8' }, 'video'],
    [{ url: 'https://a.com/song.mp3' }, 'audio'],
    [{ url: 'https://a.com/rain.m4a' }, 'audio'],
    [{ url: 'https://a.com/x', mime: 'audio/mpeg' }, 'audio'],
    // .mp4 容器里只有音轨时以响应头为准
    [{ url: 'https://a.com/track.mp4', mime: 'audio/mp4' }, 'audio'],
    // HLS 播放列表的 MIME 虽以 audio/ 开头，仍是视频流
    [{ url: 'https://a.com/list', mime: 'audio/mpegurl' }, 'video'],
    [{ url: 'https://a.com/song.mp3', mime: 'application/octet-stream' }, 'audio'],
    [{ url: 'https://a.com/blob', mime: 'application/octet-stream' }, null],
    [{ url: 'https://a.com/stream', resourceType: 'media' }, 'video'],
    [{ url: 'https://a.com/song.ogg', resourceType: 'media' }, 'audio'],
    [{ url: 'https://a.com/page.html' }, null],
  ] as const)('%o → %s', (input, kind) => {
    expect(inferMediaKind(input)).toBe(kind)
  })
})

describe('getMediaDeliveryType', () => {
  it('识别 X 的音轨与视频轨分片', () => {
    expect(
      getMediaDeliveryType('https://video.twimg.com/amplify_video/123/aud/mp4a/0/3000/32000/a.m4s'),
    ).toBe('twitter-audio-track')
    expect(
      getMediaDeliveryType(
        'https://video.twimg.com/amplify_video/123/vid/avc1/0/3000/1280x720/b.m4s',
      ),
    ).toBe('twitter-video-track')
  })

  it('X 的完整 mp4 可以直接下载', () => {
    const url = 'https://video.twimg.com/amplify_video/123/vid/avc1/1920x1080/abc.mp4?tag=21'
    expect(getMediaDeliveryType(url)).toBe('direct')
    expect(isDirectDownloadableMediaUrl(url)).toBe(true)
  })

  it('流清单和分片不能直接下载', () => {
    expect(getMediaDeliveryType('https://a.com/live.m3u8')).toBe('stream-manifest')
    expect(getMediaDeliveryType('https://a.com/x', 'application/dash+xml')).toBe('stream-manifest')
    expect(isDirectDownloadableMediaUrl('https://a.com/live.m3u8')).toBe(false)
    expect(isDirectDownloadableMediaUrl('blob:https://a.com/1')).toBe(false)
  })
})

describe('getTwitterMediaKey', () => {
  it('视频和它的封面图得到同一个 key', () => {
    const video = 'https://video.twimg.com/ext_tw_video/9988/pu/vid/avc1/720x1280/x.mp4'
    const thumb = 'https://pbs.twimg.com/ext_tw_video_thumb/9988/pu/img/abc.jpg'
    expect(getTwitterMediaKey(video)).toBe('ext_tw_video:9988')
    expect(getTwitterMediaKey(thumb)).toBe('ext_tw_video:9988')
  })

  it('GIF 视频按文件名配对', () => {
    expect(getTwitterMediaKey('https://video.twimg.com/tweet_video/AbC.mp4')).toBe(
      'tweet_video:AbC',
    )
    expect(getTwitterMediaKey('https://pbs.twimg.com/tweet_video_thumb/AbC.jpg')).toBe(
      'tweet_video:AbC',
    )
  })

  it('非 X 地址返回 null', () => {
    expect(getTwitterMediaKey('https://a.com/amplify_video/1/x.mp4')).toBeNull()
  })
})

describe('buildMediaFileName', () => {
  it('优先使用网址里的文件名', () => {
    expect(buildMediaFileName('https://a.com/media/%E6%B5%B7.jpg', 'image')).toBe('海.jpg')
  })

  it('没有文件名时按类型和 MIME 补全', () => {
    expect(buildMediaFileName('https://a.com/', 'audio', 'audio/mpeg')).toBe('audio.mp3')
  })

  it('调用方给的文件名优先，并清理非法字符', () => {
    expect(buildMediaFileName('https://a.com/v.mp4', 'video', undefined, 'a/b:c')).toBe('a_b_c.mp4')
  })
})
