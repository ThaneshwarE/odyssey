import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createApp } from '../apps/api/src/index'

const app = createApp(() => new Date('2026-01-01T10:00:00Z'))

it('reports Worker time from the injected clock without a database', async () => {
  const res = await app.request('/api/health')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ status: 'ok', time: '2026-01-01T10:00:00.000Z' })
})

it('reports unavailable when the database binding is missing', async () => {
  const res = await app.request('/api/ready', {}, {})
  expect(res.status).toBe(503)
  expect(await res.json()).toEqual({ status: 'unavailable' })
})

it('serves the same contract that Orval reads from disk', async () => {
  const res = await app.request('/api/openapi.json')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual(JSON.parse(readFileSync('openapi.json', 'utf8')))
})
