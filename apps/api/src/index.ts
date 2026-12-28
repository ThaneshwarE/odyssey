import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import { databaseName } from '@odyssey/db'
import { systemClock, type Clock } from '@odyssey/domain'
import { registerOrdering, type Connect, type Env } from './ordering'
import { registerManagement } from './management'
import { registerAssistant } from './assistant'
import type { AgentModel } from './agent/model'

const health = z.object({ status: z.literal('ok'), time: z.iso.datetime() })
const ready = z.object({ status: z.literal('ready') })
const offline = z.object({ status: z.literal('unavailable') })

function json(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } }
}

export const contract = {
  openapi: '3.1.0',
  info: { title: 'Odyssey API', version: '0.1.0' },
}

export function createApp(clock: Clock = systemClock, connect?: Connect, model?: AgentModel) {
  const app = new OpenAPIHono<Env>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const issue = result.error.issues[0]
        const path = issue?.path.join('.')
        const message = (path ? path + ' — ' : '') + (issue?.message ?? 'Invalid request.')
        return c.json({ code: 'INVALID_REQUEST', message }, 400)
      }
    },
  })

  // Liveness only checks that the Worker can handle requests.
  app.openapi(createRoute({
    method: 'get', path: '/api/health', operationId: 'getHealth',
    responses: { 200: json('Worker is running', health) },
  }), c => c.json({ status: 'ok' as const, time: clock().toISOString() }, 200))

  // Readiness also checks the development database. Never send connection details to the browser.
  app.openapi(createRoute({
    method: 'get', path: '/api/ready', operationId: 'getReadiness',
    responses: {
      200: json('Database is reachable', ready),
      503: json('Database unavailable or misconfigured', offline),
    },
  }), async c => {
    const url = c.env?.DATABASE_URL
    try {
      if (url && await databaseName(url) === 'odyssey_dev') {
        return c.json({ status: 'ready' as const }, 200)
      }
    } catch (error) {
      console.error('Database probe failed', error instanceof Error ? error.name : 'UnknownError')
    }
    return c.json({ status: 'unavailable' as const }, 503)
  })

  app.doc31('/api/openapi.json', contract)
  registerOrdering(app, clock, connect)
  registerManagement(app, clock)
  registerAssistant(app, clock, model)
  app.notFound(c => c.json({ code: 'ROUTE_NOT_FOUND', message: 'Unknown API route or method.' }, 404))
  return app
}

export default createApp()
