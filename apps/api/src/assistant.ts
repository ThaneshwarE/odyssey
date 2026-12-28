import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import { decideProposal, storedOrder } from '@odyssey/db'
import type { Clock } from '@odyssey/domain'
import { configuredModel, type AgentModel } from './agent/model'
import { chatReply, chatRequest, runAssistant } from './agent/run'
import { failures, json, security, type Env } from './ordering'

const decision = z.strictObject({ decision: z.enum(['confirm', 'cancel']) })
const resolved = z.object({
  id: z.uuid(), status: z.enum(['confirmed', 'cancelled']), version: z.int().optional(),
  changes: z.record(z.string(), z.unknown()).optional(), orderStatus: storedOrder.shape.status.optional(),
}).openapi('ProposalDecision')

export function registerAssistant(app: OpenAPIHono<Env>, clock: Clock, model?: AgentModel) {
  app.openapi(createRoute({
    method: 'post', path: '/api/assistant/chat', operationId: 'chatWithAssistant', security,
    request: { body: { ...json('Operator message and optional cart to diagnose', chatRequest), required: true } },
    responses: { 200: json('Assistant outcome and tool trace', chatReply), ...failures },
  }), async c => {
    const answer = await runAssistant(c.var.db, c.var.restaurantId, clock, model ?? configuredModel(c.env), c.req.valid('json'))
    return c.json(answer, 200)
  })

  // Separate from the tool registry. The operator can decide only on the exact proposed change.
  app.openapi(createRoute({
    method: 'post', path: '/api/assistant/proposals/{id}/decision', operationId: 'decideProposal', security,
    request: {
      params: z.object({ id: z.uuid() }),
      body: { ...json('Explicit operator decision', decision), required: true },
    },
    responses: { 200: json('Persisted outcome', resolved), ...failures },
  }), async c => {
    const { id } = c.req.valid('param')
    return c.json(await decideProposal(c.var.db, c.var.restaurantId, id, c.req.valid('json').decision, clock), 200)
  })
}
