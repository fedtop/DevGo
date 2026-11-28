// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { startXDownloadButtons } from '@/features/media/x-download-button'
import { t } from '@/utils/i18n'

const fixture = (name: string) =>
  readFileSync(resolve(__dirname, 'fixtures', `x-action-bar-${name}.html`), 'utf8')

const BUTTON = '[data-devgo-x-download]'

afterEach(() => {
  document.body.innerHTML = ''
})

describe.each(['new', 'old'])('X 操作栏下载按钮（%s 版界面）', (version) => {
  it('插在分享按钮右边，复制出来的按钮去掉 X 自己的标识', () => {
    document.body.innerHTML = fixture(version)
    startXDownloadButtons(async () => [])

    const group = document.querySelector('[role="group"]')!
    const wrappers = group.querySelectorAll(BUTTON)
    expect(wrappers).toHaveLength(1)

    const wrapper = wrappers[0] as HTMLElement
    const share = wrapper.previousElementSibling!
    expect(share.querySelector('svg') || share.matches('button')).toBeTruthy()

    const button = (wrapper.matches('button') ? wrapper : wrapper.querySelector('button'))!
    expect(button.getAttribute('aria-label')).toBe(t('common.media.xVideo.download'))
    for (const name of ['id', 'aria-haspopup', 'data-testid', 'data-engagement-action']) {
      expect(button.hasAttribute(name)).toBe(false)
    }
    expect(button.querySelector('svg')!.style.transform).toBe('rotate(180deg)')
    // 页面上不能出现重复 id
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('重复扫描不会加第二个按钮', async () => {
    document.body.innerHTML = fixture(version)
    startXDownloadButtons(async () => [])
    document.body.append(document.createElement('div'))
    await new Promise((done) => setTimeout(done, 250))
    expect(document.querySelectorAll(BUTTON)).toHaveLength(1)
  })

  it('点击时按推文 ID 查视频，找不到时提示且不跳转', async () => {
    document.body.innerHTML = fixture(version)
    const resolver = vi.fn(async () => [])
    startXDownloadButtons(resolver)

    const wrapper = document.querySelector(BUTTON) as HTMLElement
    const button = (wrapper.matches('button') ? wrapper : wrapper.querySelector('button'))!
    const bubbled = vi.fn()
    document.querySelector('article')!.addEventListener('click', bubbled)

    button.click()
    await vi.waitFor(() => expect(button.title).toBe(t('common.media.xVideo.notFound')))
    // happy-dom 不反射 video.poster，mediaKeys 在真实浏览器里才有值，这里只核对推文 ID
    expect(resolver).toHaveBeenCalledWith(
      expect.objectContaining({ tweetId: '2125641758432284978' }),
    )
    expect(bubbled).not.toHaveBeenCalled()
  })
})

it('没有视频的推文不加按钮', () => {
  document.body.innerHTML = fixture('new')
  document.querySelector('[data-testid="videoComponent"]')!.remove()
  startXDownloadButtons(async () => [])
  expect(document.querySelector(BUTTON)).toBeNull()
})
