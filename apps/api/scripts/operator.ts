import type { Database } from '@odyssey/db'
import { createApp } from '../src/index'
import type { AgentModel } from '../src/agent/model'

// Local examples and tests exercise the same validation and tenant middleware as the Worker.
export function operator(db: Database, token = 'demo-sakura', model?: AgentModel) {
  const app = createApp(() => new Date('2026-07-11T18:20:00Z'), () => ({ db, close: async () => {} }), model)
  return async (method: string, path: string, body?: unknown, retryKey?: string) => {
    const headers = new Headers({ 'content-type': 'application/json' })
    if (token) headers.set('authorization', 'Bearer ' + token)
    if (retryKey) headers.set('idempotency-key', retryKey)
    const res = await app.request('/api/' + path, { method, headers, body: JSON.stringify(body) },
      { DATABASE_URL: 'injected-test-connection' })
    return { status: res.status, data: await res.json() }
  }
}
