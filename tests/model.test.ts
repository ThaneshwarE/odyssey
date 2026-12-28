import { afterEach, expect, it, vi } from 'vitest'
import { configuredModel } from '../apps/api/src/agent/model'

afterEach(() => vi.unstubAllGlobals())

it('requests a single OpenAI function call and decodes the JSON argument string', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({
    status: 'completed', output: [{ type: 'reasoning' },
      { type: 'function_call', name: 'inspect_order', arguments: '{"orderId":"M-1002"}' }],
  }))
  vi.stubGlobal('fetch', fetch)
  const run = configuredModel({ OPENAI_API_KEY: 'test-only' })
  expect(await run('Inspect order M-1002')).toEqual({ name: 'inspect_order', arguments: { orderId: 'M-1002' } })
  const [url, init] = fetch.mock.calls[0]!
  expect(url).toBe('https://api.openai.com/v1/responses')
  const body = JSON.parse(String(init.body))
  expect(body).toMatchObject({ store: false, tool_choice: 'required', parallel_tool_calls: false })
  expect(body.tools.map((t: { name: string }) => t.name)).toEqual([
    'diagnose', 'propose_delivery', 'propose_pickup', 'inspect_order', 'propose_order_action', 'clarify',
  ])
  expect(JSON.stringify(body)).not.toContain('test-only')
})

it('never sends OpenAI credentials to the local model, and rejects multiple tool calls', async () => {
  const fn = { function: { name: 'diagnose', arguments: { fulfillment: 'pickup' } } }
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({
    done: true, message: { tool_calls: [fn, fn] },
  }))
  vi.stubGlobal('fetch', fetch)
  const run = configuredModel({ OPENAI_API_KEY: 'test-only', OLLAMA_MODEL: 'local' })
  await expect(run('Why is pickup unavailable?')).rejects.toMatchObject({ code: 'INVALID_CALL' })
  const [url, init] = fetch.mock.calls[0]!
  expect(url).toBe('http://127.0.0.1:11434/api/chat')
  expect(new Headers(init.headers).has('authorization')).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('stops on missing configuration, HTTP errors, invalid JSON arguments and incomplete generation', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response('private detail', { status: 429 }))
    .mockResolvedValueOnce(Response.json({
      status: 'completed', output: [{ type: 'function_call', name: 'diagnose', arguments: '{' }],
    })).mockResolvedValueOnce(Response.json({ status: 'incomplete', output: [] }))
  vi.stubGlobal('fetch', fetch)
  await expect(configuredModel({})('hello')).rejects.toMatchObject({ code: 'MODEL_UNCONFIGURED' })
  expect(fetch).not.toHaveBeenCalled()
  const run = configuredModel({ OPENAI_API_KEY: 'test-only' })
  await expect(run('hello')).rejects.toMatchObject({ code: 'MODEL_HTTP_ERROR', message: 'Model request failed (HTTP 429).' })
  for (let i = 0; i < 2; i++) await expect(run('hello')).rejects.toMatchObject({ code: 'INVALID_CALL' })
  expect(fetch).toHaveBeenCalledTimes(3)
})
