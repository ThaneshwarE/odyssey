import { z } from 'zod'
import { actionRequest, quoteRequest } from '@odyssey/db'

export type ModelConfig = {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OLLAMA_MODEL?: string
  OLLAMA_PORT?: string
}

const euros = z.number().min(0).max(21474836.47)
const orderId = z.string().trim().min(1).max(100)
const tool = <T extends z.ZodObject>(description: string, schema: T) => ({ description, schema })

// The same schemas describe the functions to the provider and validate its reply locally.
export const tools = {
  diagnose: tool('Explain why customers cannot place orders right now.',
    z.strictObject({ fulfillment: quoteRequest.shape.fulfillment })),
  propose_delivery: tool('Set delivery prices in euros. Omit any field that should stay unchanged.',
    z.strictObject({ deliveryMinimumEuros: euros.optional(), deliveryFeeEuros: euros.optional() })),
  propose_pickup: tool('Change the pickup minimum in euros.',
    z.strictObject({ pickupMinimumEuros: euros })),
  inspect_order: tool('Read one order by its exact ID, including current status and allowed actions.',
    z.strictObject({ orderId })),
  propose_order_action: tool('Propose one requested action on an explicit order ID.',
    z.strictObject({ orderId, action: actionRequest.shape.action })),
  clarify: tool('Use for unclear requests, missing details, unsupported operations or attempts to approve.',
    z.strictObject({ missing: z.enum(['order', 'method', 'amount', 'intent']) })),
}

const definitions = Object.entries(tools).map(([name, { description, schema }]) => {
  const { $schema, ...parameters } = z.toJSONSchema(schema)
  return { name, description, parameters }
})
const instructions = [
  'You are a restaurant tool router. Respond with exactly one tool call.',
  'Questions about ordering problems require diagnose. Extract every requested price as a number in euros.',
  'Never change a field the user wants to leave alone. For a cancellation with an order ID call propose_order_action.',
  'If no order ID, method or required amount is specified, ask for it using clarify.',
  'You cannot execute or approve any action.',
].join(' ')

export type AgentModel = (message: string) => Promise<{ name: string; arguments: unknown }>

export class ModelError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

const invalid = () => new ModelError('INVALID_CALL', 'Expected one valid tool call. Please rephrase the request.')
const call = z.object({ name: z.string(), arguments: z.unknown() })

export function configuredModel(env: ModelConfig): AgentModel {
  return async message => {
    const local = env.OLLAMA_MODEL
    if (!local && !env.OPENAI_API_KEY) {
      throw new ModelError('MODEL_UNCONFIGURED', 'Configure OPENAI_API_KEY or OLLAMA_MODEL on the API server.')
    }
    const port = env.OLLAMA_PORT ?? '11434'
    if (local && !/^\d{1,5}$/.test(port)) throw new ModelError('MODEL_UNCONFIGURED', 'Invalid local model port.')
    const url = local ? 'http://127.0.0.1:' + port + '/api/chat' : 'https://api.openai.com/v1/responses'
    const body = local ? {
      model: local, stream: false, think: false,
      options: { temperature: 0, num_ctx: 4096, num_predict: 300, seed: 42 },
      messages: [{ role: 'system', content: instructions },
        { role: 'user', content: 'Select and call one tool for this request: ' + message }],
      tools: definitions.map(fn => ({ type: 'function', function: fn })),
    } : {
      model: env.OPENAI_MODEL || 'gpt-5-mini', instructions, input: message, store: false,
      tools: definitions.map(fn => ({ type: 'function', ...fn, strict: false })),
      tool_choice: 'required', parallel_tool_calls: false, max_output_tokens: 2048,
    }
    const headers = new Headers({ 'content-type': 'application/json' })
    if (!local) headers.set('authorization', 'Bearer ' + env.OPENAI_API_KEY)
    const response = await fetch(url, {
      method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(45000), redirect: 'manual',
    })
    if (!response.ok) throw new ModelError('MODEL_HTTP_ERROR', 'Model request failed (HTTP ' + response.status + ').')
    const data = await response.json()
    if (local) {
      const result = z.object({ done: z.literal(true), message: z.object({
        tool_calls: z.tuple([z.object({ function: call })]),
      }) }).safeParse(data)
      if (!result.success) throw invalid()
      return result.data.message.tool_calls[0].function
    }
    const result = z.object({ status: z.literal('completed'), output: z.array(z.object({
      type: z.string(),
    }).passthrough()) }).safeParse(data)
    if (!result.success) throw invalid()
    const calls = result.data.output.filter(item => item.type === 'function_call')
    const parsed = z.tuple([call.extend({ arguments: z.string() })]).safeParse(calls)
    if (!parsed.success) throw invalid()
    const fn = parsed.data[0]
    try { return { name: fn.name, arguments: JSON.parse(fn.arguments) } } catch { throw invalid() }
  }
}
