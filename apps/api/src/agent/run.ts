import { z } from '@hono/zod-openapi'
import { getOrder, proposeAction, proposeSettings, quoteRequest, type Database } from '@odyssey/db'
import { OrderingError, type Clock, type OrderAction } from '@odyssey/domain'
import { diagnose, money } from './diagnose'
import { ModelError, tools, type AgentModel } from './model'

export const chatRequest = z.strictObject({
  message: z.string().trim().min(1).max(1500),
  cart: quoteRequest.shape.items.optional(),
})
const fields = z.record(z.string(), z.unknown())
export const chatReply = z.object({
  outcome: z.enum(['answered', 'clarification', 'pending', 'failed']),
  message: z.string(),
  proposal: z.object({
    id: z.uuid(), kind: z.enum(['settings_patch', 'order_action']), orderId: z.string().nullable().optional(),
    expectedVersion: z.int(), before: fields, after: fields, changes: fields,
  }).optional(),
  trace: z.object({ tool: z.string().nullable(), arguments: fields, result: fields }),
}).openapi('AssistantReply')

const questions = {
  order: 'Which order do you mean? Include the exact order ID and what you want to do.',
  method: 'Do you mean delivery or pickup? Please restate the request with one method.',
  amount: 'Which minimum or fee should change, and to what exact euro amount? Include the method.',
  intent: 'Please specify one task, such as checking delivery, setting a minimum or inspecting an order by ID.',
}

// A valid tool shape can still express the wrong intent. Only draft one named
// action on one explicit order. The API issues UUIDs and seeds short demo IDs.
const actionWords: Record<OrderAction, RegExp> = {
  accept: /\baccept\b/i,
  reject: /\b(reject|decline)\b/i,
  start_preparing: /\b(prepar(e|ing)|start prep|start cooking)\b/i,
  mark_ready: /\bready\b/i,
  complete: /\b(complete|completed|finish|delivered|picked up)\b/i,
  cancel: /\bcancel\b/i,
}

// A model can mistake a question about an action for permission to propose it.
function unclearIntent(message: string) {
  return /\b(not|never|don['’]t|instead|or)\b/i.test(message) ||
    /^(?:please\s+)?(?:what|why|when|how|show|check|inspect|is|are|does|(?:can|could|should|may) (?:i|we))\b/i.test(message)
}

function requestedAction(message: string, action: OrderAction) {
  const text = message.replaceAll('_', ' ')
  if (unclearIntent(text)) return false
  return actionWords[action].test(text) && Object.values(actionWords).filter(word => word.test(text)).length === 1
}

// Ignore explicit instructions to preserve a method. A pricing tool can change
// only one method, so a remaining request for both needs clarification.
function requestedPricing(message: string) {
  return message.replace(
    /\b(?:leave|keep)\s+(?:the\s+)?(?:pickup|delivery)(?:\s+(?:minimum|fee|pricing|prices))?\s+(?:unchanged|alone|as is)\b/gi, '',
  )
}

// The model extracts euros. Require an explicit, matching user amount for each change.
// Never silently round excess decimal places or accept a model-generated default of zero.
function pricing(message: string, values: Record<string, number>) {
  const amounts = (message.match(/-?\d+(?:[.,]\d+)?/g) ?? []).map(v => Number(v.replace(',', '.')))
  const patch: Record<string, number> = {}
  if (/[-−]\s*(?:€|\d)|\b(?:cents?|dollars?|pounds?|usd|gbp|percent)\b|%/i.test(message)) return
  if (/\p{Sc}/u.test(message.replaceAll('€', ''))) return
  // Matching the set of numbers alone would allow the model to swap the fee
  // and minimum. Require an unambiguous pairing in the order they appear.
  const fields = message.match(/\b(fee|charge|cost|min|minimum|threshold)\b/gi) ?? []
  const keys = fields.map(word => /^(fee|charge|cost)$/i.test(word)
    ? 'deliveryFeeEuros' : values.pickupMinimumEuros !== undefined ? 'pickupMinimumEuros' : 'deliveryMinimumEuros')
  if (new Set(keys).size !== keys.length || keys.length !== Object.keys(values).length) return
  if (keys.length !== amounts.length || keys.some((key, i) => values[key] !== amounts[i])) return
  for (const [key, euros] of Object.entries(values)) {
    if (!/^\d+(\.\d{1,2})?$/.test(String(euros))) return
    patch[key.replace('Euros', 'Cents')] = Math.round(euros * 100)
  }
  if (keys.length) return patch
}

const labels: Record<string, string> = {
  deliveryMinimumCents: 'Delivery minimum', deliveryFeeCents: 'Delivery fee', pickupMinimumCents: 'Pickup minimum',
}

export async function runAssistant(
  db: Database, restaurantId: string, clock: Clock, model: AgentModel, input: z.infer<typeof chatRequest>,
): Promise<z.infer<typeof chatReply>> {
  const { message, cart } = input
  let tool: string | null = null
  let args: Record<string, unknown> = {}
  const trace = (result: Record<string, unknown>) => ({ tool, arguments: args, result })
  const clarify = (missing: keyof typeof questions) => ({
    outcome: 'clarification' as const, message: questions[missing], trace: trace({ missing }),
  })
  const fail = (code: string, reason: string) => ({
    outcome: 'failed' as const, message: reason, trace: trace({ code, message: reason }),
  })

  // One model turn, one validated call. No database output is sent back into a prompt.
  let call: Awaited<ReturnType<AgentModel>>
  try {
    call = await model(message)
  } catch (error) {
    if (error instanceof ModelError) return fail(error.code, error.message)
    return fail('MODEL_UNAVAILABLE', 'Could not get a response from the model. No tool ran.')
  }
  if (!Object.hasOwn(tools, call.name)) return fail('UNKNOWN_TOOL', 'The model requested an unavailable tool.')
  tool = call.name
  try {
    switch (tool) {
      case 'clarify': {
        const parsed = tools.clarify.schema.parse(call.arguments)
        args = parsed
        return clarify(parsed.missing)
      }
      case 'diagnose': {
        const parsed = tools.diagnose.schema.parse(call.arguments)
        args = cart ? { ...parsed, cart } : parsed
        if (!message.toLowerCase().includes(parsed.fulfillment)) return clarify('method')
        const answer = await diagnose(db, restaurantId, clock, parsed.fulfillment, cart)
        return { outcome: 'answered', message: answer.message, trace: trace(answer.result) }
      }
      case 'inspect_order':
      case 'propose_order_action': {
        const parsed: { orderId: string; action?: OrderAction } = tools[tool].schema.parse(call.arguments)
        args = parsed
        const { orderId } = parsed
        if (!message.split(/[\s,.:;!?#()]+/).includes(orderId)) return clarify('order')
        const ids = message.match(/\b(?:[MS]-\d+|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\b/gi) ?? []
        if (new Set(ids).size > 1) return clarify('order')
        if (parsed.action !== undefined) {
          if (!requestedAction(message, parsed.action)) return clarify('order')
          const proposal = await proposeAction(db, restaurantId, orderId, parsed.action)
          return { outcome: 'pending', proposal, trace: trace({ proposalId: proposal.id, status: 'pending' }),
            message: 'Confirm ' + parsed.action + ' for ' + orderId + '? ' + proposal.before.status + ' → ' + proposal.after.status + '.' }
        }
        const { status, version, totalCents, fulfillment, allowedActions, items } = await getOrder(db, restaurantId, orderId)
        const result = { orderId, status, version, totalCents, fulfillment, allowedActions,
          items: items.map(({ menuItemId, quantity }) => ({ menuItemId, quantity })) }
        return { outcome: 'answered', trace: trace(result),
          message: orderId + ' is ' + status + ' for ' + fulfillment + ', total ' + money(totalCents) +
            '. Available actions are ' + (allowedActions.join(', ') || 'none') + '.' }
      }
      case 'propose_delivery':
      case 'propose_pickup': {
        const values = tools[tool].schema.parse(call.arguments)
        args = values
        if (unclearIntent(message)) return clarify('intent')
        const method = tool === 'propose_delivery' ? 'delivery' : 'pickup'
        const requested = requestedPricing(message)
        const methods = new Set(requested.toLowerCase().match(/\b(?:delivery|pickup)\b/g))
        if (methods.size !== 1 || !methods.has(method)) return clarify('method')
        const changes = pricing(requested, values)
        if (!changes) return clarify('amount')
        const proposal = await proposeSettings(db, restaurantId, changes)
        const summary = Object.entries(changes).map(([key, cents]) => {
          const previous = proposal.before[key]
          if (typeof previous !== 'number') throw new Error('Expected a price setting')
          return labels[key] + ' ' + money(previous) + ' → ' + money(cents)
        }).join('. ')
        return { outcome: 'pending', proposal, message: summary + '. Confirm these changes?',
          trace: trace({ proposalId: proposal.id, status: 'pending' }) }
      }
      default: return clarify('intent')
    }
  } catch (error) {
    if (error instanceof z.ZodError) return fail('INVALID_ARGUMENTS', 'Tool arguments failed validation. Please rephrase.')
    if (error instanceof OrderingError) return fail(error.code, error.message)
    return fail('TOOL_FAILED', 'The tool failed. No order or settings change was executed.')
  }
}
