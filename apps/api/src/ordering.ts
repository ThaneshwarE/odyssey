import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import { HTTPException } from 'hono/http-exception'
import {
  actionRequest, changeSettings, createQuote, openDatabase, quoteRequest, readSettings, restaurantForToken,
  retryKey, settingsChange, settingsView, storedOrder, submission, submitOrder, type Database,
} from '@odyssey/db'
import { allowedActions, OrderingError, type Clock } from '@odyssey/domain'
import type { ModelConfig } from './agent/model'

export type Env = {
  Bindings: ModelConfig & { DATABASE_URL?: string }
  Variables: { db: Database; restaurantId: string }
}

export type Connect = (url: string) => { db: Database; close: () => Promise<void> }

export const security = [{ bearerAuth: [] }]
const problem = z.object({
  code: z.string(), message: z.string(), details: z.record(z.string(), z.number()).optional(),
}).openapi('OrderingProblem')

export const receipt = z.object({
  id: z.string(), customerId: z.string(), fulfillment: quoteRequest.shape.fulfillment,
  createdAt: z.iso.datetime(), fulfillAt: z.iso.datetime(),
  subtotalCents: z.int(), deliveryFeeCents: z.int(), totalCents: z.int(),
  items: z.array(z.object({
    menuItemId: z.string(), itemName: z.string(), quantity: z.int(), unitPriceCents: z.int(),
  })),
})
export const orderSummary = receipt.omit({ items: true }).extend({
  quoteId: z.string(), status: storedOrder.shape.status, version: z.int(),
  allowedActions: z.array(actionRequest.shape.action),
}).openapi('OrderSummary')
const orderView = orderSummary.extend({
  notes: z.string(), items: receipt.shape.items, replayed: z.boolean(),
}).openapi('SubmittedOrder')

// Expose only receipt fields. Internal tenant IDs, retry keys and fingerprints stay private.
export function serialize<T extends { createdAt: Date; fulfillAt: Date }>(value: T) {
  return { ...value, createdAt: value.createdAt.toISOString(), fulfillAt: value.fulfillAt.toISOString() }
}

export function json<T extends z.ZodType>(description: string, schema: T) {
  return { description, content: { 'application/json': { schema } } }
}
export const failures = {
  400: json('Invalid input', problem),
  401: json('Missing or unknown bearer token', problem),
  404: json('Resource not found in this restaurant', problem),
  409: json('Conflicting version, quote or retry', problem),
  422: json('Ordering rules rejected the request', problem),
  500: json('Unexpected server failure', problem),
  503: json('Database unavailable', problem),
}

function statusFor(code: string) {
  if (code.endsWith('_NOT_FOUND')) return 404
  if (['QUOTE_CHANGED', 'QUOTE_USED', 'RETRY_CONFLICT', 'VERSION_CONFLICT', 'PROPOSAL_CLOSED'].includes(code)) return 409
  return 422
}

export function registerOrdering(app: OpenAPIHono<Env>, clock: Clock, connect: Connect = openDatabase) {
  app.openAPIRegistry.registerComponent('securitySchemes', 'bearerAuth', { type: 'http', scheme: 'bearer' })

  // Registered after the public health and contract routes. All ordering routes pass here.
  app.use('/api/*', async (c, next) => {
    const token = /^Bearer +([^\s]+)$/i.exec(c.req.header('authorization') ?? '')?.[1]
    const unauthorized = () => c.json({ code: 'UNAUTHORIZED', message: 'A valid restaurant token is required.' }, 401)
    if (!token) return unauthorized()
    if (!c.env?.DATABASE_URL) return c.json({ code: 'UNAVAILABLE', message: 'Database unavailable.' }, 503)
    const { db, close } = connect(c.env.DATABASE_URL)
    try {
      const restaurantId = await restaurantForToken(db, token)
      if (!restaurantId) return unauthorized()
      c.set('db', db)
      c.set('restaurantId', restaurantId)
      await next()
    } finally {
      await close()
    }
  })

  app.onError((error, c) => {
    if (error instanceof OrderingError) {
      return c.json({ code: error.code, message: error.message, details: error.details }, statusFor(error.code))
    }
    if (error instanceof HTTPException && error.status === 400) {
      return c.json({ code: 'INVALID_REQUEST', message: 'Expected valid JSON.' }, 400)
    }
    console.error('Request failed', error.name)
    return c.json({ code: 'INTERNAL_ERROR', message: 'Could not finish this request.' }, 500)
  })

  app.openapi(createRoute({
    method: 'get', path: '/api/settings', operationId: 'getSettings', security,
    responses: { 200: json('Settings and hours', settingsView), ...failures },
  }), async c => c.json(await readSettings(c.var.db, c.var.restaurantId), 200))

  app.openapi(createRoute({
    method: 'patch', path: '/api/settings', operationId: 'patchSettings', security,
    request: { body: { ...json('Only the fields to change, plus the observed version', settingsChange), required: true } },
    responses: { 200: json('Updated settings', settingsView), ...failures },
  }), async c => c.json(await changeSettings(c.var.db, c.var.restaurantId, c.req.valid('json')), 200))

  app.openapi(createRoute({
    method: 'post', path: '/api/quotes', operationId: 'createQuote', security,
    request: { body: { ...json('Customer, method and quantities', quoteRequest), required: true } },
    responses: { 201: json('Review this price before checkout', receipt.openapi('Quote')), ...failures },
  }), async c => {
    const quote = await createQuote(c.var.db, c.var.restaurantId, c.req.valid('json'), clock)
    return c.json(receipt.parse(serialize(quote)), 201)
  })

  app.openapi(createRoute({
    method: 'post', path: '/api/orders', operationId: 'submitOrder', security,
    request: {
      headers: z.object({ 'idempotency-key': retryKey }),
      body: { ...json('Reviewed quote and optional order notes', submission), required: true },
    },
    responses: { 201: json('Order created', orderView), 200: json('Existing order returned', orderView), ...failures },
  }), async c => {
    const key = c.req.valid('header')['idempotency-key']
    const { order, items, replayed } = await submitOrder(c.var.db, c.var.restaurantId, c.req.valid('json'), key, clock)
    const body = orderView.parse({ ...serialize(order), items, replayed, allowedActions: allowedActions(order.status) })
    return replayed ? c.json(body, 200) : c.json(body, 201)
  })
}
