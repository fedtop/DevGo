import { describe, expect, it } from 'vitest'

import {
  extractXVideos,
  getSyndicationUrl,
  getXVideoFileName,
  isXHost,
  isXVideoUrl,
  sortXVideos,
} from '@/features/media/x-video'

const V = 'https://video.twimg.com/amplify_video/2125641730489782272/vid/avc1'

/** 精简自 X GraphQL 推文详情的返回结构：视频在 legacy.extended_entities.media 里 */
const graphqlResponse = {
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          entries: [
            {
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      rest_id: '2125641758432284978',
                      legacy: {
                        extended_entities: {
                          media: [
                            {
                              type: 'video',
                              media_url_https:
                                'https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg',
                              expanded_url: 'https://x.com/NASA/status/2125641758432284978/video/1',
                              video_info: {
                                variants: [
                                  {
                                    content_type: 'application/x-mpegURL',
                                    url: `${V}/pl/list.m3u8`,
                                  },
                                  {
                                    bitrate: 288000,
                                    content_type: 'video/mp4',
                                    url: `${V}/480x270/a.mp4?tag=21`,
                                  },
                                  {
                                    bitrate: 10368000,
                                    content_type: 'video/mp4',
                                    url: `${V}/1920x1080/c.mp4?tag=21`,
                                  },
                                  {
                                    bitrate: 2176000,
                                    content_type: 'video/mp4',
                                    url: `${V}/1280x720/b.mp4?tag=21`,
                                  },
                                ],
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
          ],
        },
      ],
    },
  },
}

/** 公开嵌入接口（cdn.syndication.twimg.com）的结构：mediaDetails + 用 src/type 字段 */
const syndicationResponse = {
  id_str: '1',
  mediaDetails: [
    {
      media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/9/pu/img/t.jpg',
      video_info: {
        variants: [
          {
            type: 'video/mp4',
            src: 'https://video.twimg.com/ext_tw_video/9/pu/vid/720x1280/v.mp4',
          },
          { type: 'video/mp4', src: 'https://evil.example.com/v.mp4' },
        ],
      },
    },
  ],
}

describe('extractXVideos', () => {
  it('从 GraphQL 返回里取出所有 mp4，丢掉 m3u8，带上作者和推文 ID', () => {
    const videos = extractXVideos(graphqlResponse)
    expect(videos.map((video) => [video.width, video.height])).toEqual(
      expect.arrayContaining([
        [480, 270],
        [1920, 1080],
        [1280, 720],
      ]),
    )
    expect(videos).toHaveLength(3)
    expect(videos.every((video) => video.user === 'NASA')).toBe(true)
    expect(videos.every((video) => video.tweetId === '2125641758432284978')).toBe(true)
  })

  it('公开嵌入接口的结构也能解析，非 X CDN 的地址被拒绝', () => {
    const videos = extractXVideos(syndicationResponse, { tweetId: '9' })
    expect(videos).toHaveLength(1)
    expect(videos[0]).toMatchObject({ tweetId: '9', width: 720, height: 1280 })
  })

  it('同一档 mp4 带不同 ?tag= 时只保留一条', () => {
    const dup = {
      a: graphqlResponse,
      b: JSON.parse(JSON.stringify(graphqlResponse).replace(/tag=21/g, 'tag=12')),
    }
    expect(extractXVideos(dup)).toHaveLength(3)
  })
})

describe('sortXVideos / getXVideoFileName', () => {
  it('同一推文按清晰度从高到低', () => {
    const sorted = sortXVideos(extractXVideos(graphqlResponse))
    expect(sorted.map((video) => video.height)).toEqual([1080, 720, 270])
  })

  it('文件名按短边标清晰度', () => {
    expect(
      getXVideoFileName({ url: '', user: 'NASA', tweetId: '1', width: 1920, height: 1080 }),
    ).toBe('X_NASA_1_1080p.mp4')
    expect(getXVideoFileName({ url: '', tweetId: '2', width: 720, height: 1280 })).toBe(
      'X_2_720p.mp4',
    )
  })
})

describe('isXVideoUrl / isXHost', () => {
  it('只接受 video.twimg.com 上的 https mp4', () => {
    expect(isXVideoUrl('https://video.twimg.com/a/b.mp4?tag=1')).toBe(true)
    expect(isXVideoUrl('http://video.twimg.com/a/b.mp4')).toBe(false)
    expect(isXVideoUrl('https://video.twimg.com/a/list.m3u8')).toBe(false)
    expect(isXVideoUrl('https://video.twimg.com.evil.com/a.mp4')).toBe(false)
    expect(isXVideoUrl(42)).toBe(false)
  })

  it('识别 x.com / twitter.com 及其子域名', () => {
    expect(isXHost('x.com')).toBe(true)
    expect(isXHost('mobile.twitter.com')).toBe(true)
    expect(isXHost('notx.com')).toBe(false)
  })

  it('嵌入接口地址带推文 ID 和 token', () => {
    const url = new URL(getSyndicationUrl('2125641758432284978'))
    expect(url.hostname).toBe('cdn.syndication.twimg.com')
    expect(url.searchParams.get('id')).toBe('2125641758432284978')
    expect(url.searchParams.get('token')).toMatch(/^[0-9a-z]+$/)
  })
})
