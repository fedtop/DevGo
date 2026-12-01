import { afterEach, describe, expect, it, vi } from 'vitest'

import { chatWithTools, completeChat, type ToolDefinition } from '@/api/llm'
import {
  getLlmPreset,
  toolCallParams,
  translationParams,
  type LlmConfig,
} from '@/features/translate/llm-config'

/** OpenAI 在 2027-01-14 停用的模型（https://developers.openai.com/api/docs/deprecations） */
const SHUT_DOWN_14_JAN_2027 = ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1']

const tool: ToolDefinition = {
  type: 'function',
  function: { name: 'get_time', parameters: { type: 'object', properties: {} } },
}

function openaiConfig(model: string): LlmConfig {
  return { preset: 'openai', baseUrl: 'https://api.openai.com/v1', model, prompt: '' }
}

/** 拦截 fetch，返回一段非流式 JSON 回答；调用返回值可读出发出的请求体 */
function captureRequestBody(): () => Record<string, unknown> {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        headers: { 'content-type': 'application/json' },
      }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return () => JSON.parse(String(fetchMock.mock.calls[0][1].body)) as Record<string, unknown>
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('OpenAI preset', () => {
  it('defaults to gpt-6-luna and offers no model that shuts down on 14 Jan 2027', () => {
    const preset = getLlmPreset('openai')
    expect(preset?.model).toBe('gpt-6-luna')
    expect(preset?.models?.[0]).toBe('gpt-6-luna')
    for (const model of SHUT_DOWN_14_JAN_2027) expect(preset?.models).not.toContain(model)
  })
})

describe('toolCallParams', () => {
  it('sets reasoning_effort "none" for the GPT-6 models that need it for tool calls', () => {
    expect(toolCallParams('gpt-6-luna')).toEqual({ reasoning_effort: 'none' })
    expect(toolCallParams(' gpt-6-sol ')).toEqual({ reasoning_effort: 'none' })
  })

  it('adds nothing for other models and providers', () => {
    for (const model of [
      'gpt-5.6-terra',
      'gpt-6.1-sol',
      'deepseek-chat',
      'glm-5.3',
      'openai/gpt-6-luna',
    ]) {
      expect(toolCallParams(model)).toEqual({})
    }
  })
})

describe('chatWithTools', () => {
  it('sends reasoning_effort "none" with the tools for gpt-6-luna', async () => {
    const body = captureRequestBody()
    const result = await chatWithTools({
      config: openaiConfig('gpt-6-luna'),
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'What time is it?' }],
      tools: [tool],
    })
    expect(result.content).toBe('ok')
    expect(body()).toMatchObject({ model: 'gpt-6-luna', tools: [tool], reasoning_effort: 'none' })
  })

  it('leaves the request as before for other models and for calls without tools', async () => {
    const other = captureRequestBody()
    await chatWithTools({
      config: { ...openaiConfig('deepseek-chat'), baseUrl: 'https://api.deepseek.com/v1' },
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'What time is it?' }],
      tools: [tool],
    })
    expect(other()).not.toHaveProperty('reasoning_effort')

    const noTools = captureRequestBody()
    await chatWithTools({
      config: openaiConfig('gpt-6-luna'),
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'Hello' }],
      tools: [],
    })
    expect(noTools()).not.toHaveProperty('reasoning_effort')
    expect(noTools()).not.toHaveProperty('tools')
  })
})

describe('translationParams', () => {
  it('turns reasoning off for the models that support reasoning_effort "none"', () => {
    for (const model of ['gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-terra', 'gpt-6-luna-2026-10-14']) {
      expect(translationParams(model)).toEqual({ reasoning_effort: 'none' })
    }
  })

  it('adds nothing for models that reject "none" or are not OpenAI models', () => {
    for (const model of [
      'gpt-6-astra',
      'gpt-6.1-sol',
      'gpt-5.6-terra',
      'deepseek-chat',
      'openai/gpt-6-luna',
    ]) {
      expect(translationParams(model)).toEqual({})
    }
  })
})

describe('completeChat (translation)', () => {
  it('sends reasoning_effort "none" for gpt-6-luna', async () => {
    const body = captureRequestBody()
    expect(
      await completeChat({
        config: openaiConfig('gpt-6-luna'),
        apiKey: 'test-key',
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    ).toBe('ok')
    expect(body()).toMatchObject({ model: 'gpt-6-luna', reasoning_effort: 'none' })
  })

  it('leaves other providers unchanged', async () => {
    const body = captureRequestBody()
    await completeChat({
      config: { ...openaiConfig('deepseek-chat'), baseUrl: 'https://api.deepseek.com/v1' },
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'Hello' }],
    })
    expect(body()).toEqual({
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: 'Hello' }],
      stream: true,
    })
  })
})
