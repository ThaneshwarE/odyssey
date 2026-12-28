import { afterEach, expect, it, vi } from 'vitest'
import { ApiError, initialOverview, restaurantClient } from '../apps/web/src/client'
import { makePatch, toTime } from '../apps/web/src/settingsForm'
import { demoRestaurants } from '../packages/db/scripts/seed'

const mario = demoRestaurants[0]!
const settings = { ...mario.config, weeklyHours: mario.hours, version: 4 }

function example() {
  const data = new FormData()
  for (const [key, value] of Object.entries(mario.config)) {
    data.set(key, key.endsWith('Cents') ? (Number(value) / 100).toFixed(2) : String(value))
  }
  for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
    data.set(day, 'on')
    data.set(day + '-opens', '10:00')
    data.set(day + '-closes', '22:00')
  }
  return data
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('recovers when the dashboard loads before the API and stops after four failed reads', async () => {
  vi.useFakeTimers()
  const overview = vi.fn().mockRejectedValue(new TypeError('offline'))
  const signal = new AbortController().signal
  const failure = expect(initialOverview({ overview }, signal)).rejects.toThrow('offline')
  await vi.runAllTimersAsync()
  await failure
  expect(overview).toHaveBeenCalledTimes(4)
  overview.mockClear().mockRejectedValueOnce(new SyntaxError('proxy error')).mockResolvedValueOnce({ settings })
  const recovered = initialOverview({ overview }, signal)
  await vi.runAllTimersAsync()
  expect(await recovered).toEqual({ settings })
  expect(overview).toHaveBeenCalledTimes(2)
})

it('never retries a rejected token or a previous restaurant after switching', async () => {
  vi.useFakeTimers()
  const controller = new AbortController()
  const overview = vi.fn().mockRejectedValueOnce(new ApiError({ code: 'UNAUTHORIZED', message: 'Invalid token' }))
    .mockRejectedValue(new TypeError('offline'))
  await expect(initialOverview({ overview }, controller.signal)).rejects.toThrow('Invalid token')
  const pending = expect(initialOverview({ overview }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  controller.abort()
  await vi.runAllTimersAsync()
  await pending
  expect(overview).toHaveBeenCalledTimes(2)
})

it('only sends edited settings and preserves the version the operator saw', () => {
  const form = example()
  expect(makePatch(settings, form).changes).toEqual({})
  form.set('deliveryFeeCents', '3,50')
  form.delete('autoAccept')
  expect(makePatch(settings, form)).toEqual({
    changes: { deliveryFeeCents: 350, autoAccept: false }, expectedVersion: 4,
  })
  form.set('deliveryFeeCents', '3.555')
  expect(() => makePatch(settings, form)).toThrow(/decimal/)
})

it('converts local hours, including closed days, midnight and overnight windows', () => {
  const form = example()
  form.delete('Monday')
  form.set('Saturday-closes', '02:00')
  form.set('Sunday-closes', '00:00')
  const { weeklyHours } = makePatch(settings, form).changes
  expect(weeklyHours).toHaveLength(6)
  expect(weeklyHours?.at(0)?.weekday).toBe(2)
  expect(weeklyHours?.at(-2)).toEqual({ weekday: 6, opens: 600, closes: 120 })
  expect(weeklyHours?.at(-1)?.closes).toBe(0)
  expect(toTime(5)).toBe('00:05')
  form.set('Sunday-opens', '00:00')
  expect(() => makePatch(settings, form)).toThrow(/Sunday/)
})

it('uses the generated client for separate scoped chat and decision requests', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}))
  vi.stubGlobal('fetch', fetch)
  const api = restaurantClient('demo-sakura')
  await api.chat({ message: 'Cancel order S-2003' })
  expect(fetch).toHaveBeenCalledTimes(1)
  await api.decide('draft-id', 'confirm')
  const calls = fetch.mock.calls.map(([url, init]) => ({
    url, method: init.method, authorization: new Headers(init.headers).get('authorization'), body: JSON.parse(String(init.body)),
  }))
  expect(calls).toEqual([
    { url: '/api/assistant/chat', method: 'POST', authorization: 'Bearer demo-sakura', body: { message: 'Cancel order S-2003' } },
    { url: '/api/assistant/proposals/draft-id/decision', method: 'POST', authorization: 'Bearer demo-sakura', body: { decision: 'confirm' } },
  ])
})

it('surfaces version conflicts to the panel without automatically retrying', async () => {
  const fetch = vi.fn(async () => Response.json({ code: 'VERSION_CONFLICT', message: 'Refresh first.' }, { status: 409 }))
  vi.stubGlobal('fetch', fetch)
  await expect(restaurantClient('demo-marios').save({ changes: { autoAccept: true }, expectedVersion: 2 }))
    .rejects.toMatchObject({ problem: { code: 'VERSION_CONFLICT' } })
  expect(fetch).toHaveBeenCalledTimes(1)
})
