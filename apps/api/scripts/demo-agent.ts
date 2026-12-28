import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { openDatabase } from '@odyssey/db'
import { withConcurrentDatabase } from '../../../packages/db/scripts/concurrent'
import { configuredModel } from '../src/agent/model'
import { operator } from './operator'

const env = { ...parseEnv(await readFile(new URL('../.dev.vars', import.meta.url), 'utf8')), ...process.env }
if (!env.OLLAMA_MODEL && !env.OPENAI_API_KEY) throw new Error('Set OLLAMA_MODEL or OPENAI_API_KEY in apps/api/.dev.vars.')
const model = configuredModel(env)
const metadata = {
  provider: env.OLLAMA_MODEL ? 'Ollama' : 'OpenAI',
  model: env.OLLAMA_MODEL || env.OPENAI_MODEL || 'gpt-5-mini',
  clock: '2026-07-11T18:20:00Z',
}

await withConcurrentDatabase(async url => {
  const connection = openDatabase(url)
  try {
    const mario = operator(connection.db, 'demo-marios', model)
    const sakura = operator(connection.db, 'demo-sakura', model)
    async function turn(api: typeof mario, message: string) {
      const { status, data } = await api('POST', 'assistant/chat', { message })
      console.log(message, '\n', data.outcome, data.message, data.trace)
      assert.equal(status, 200)
      return { ...metadata, message, response: data }
    }
    const diagnosis = await turn(sakura, "Why can't customers place delivery orders right now?")
    assert.equal(diagnosis.response.outcome, 'answered')
    assert.equal(diagnosis.response.trace.result.blockers[0].code, 'DELIVERY_DISABLED')

    const before = (await mario('GET', 'settings')).data
    const draft = await turn(mario, 'Set the delivery minimum to €20 and the fee to €3.50. Leave pickup unchanged.')
    assert.equal(draft.response.outcome, 'pending')
    const expected = { deliveryMinimumCents: 2000, deliveryFeeCents: 350 }
    assert.deepEqual(draft.response.proposal.changes, expected)
    assert.deepEqual((await mario('GET', 'settings')).data, before)

    // This isolated evaluation plays the operator role for one exact fixture only.
    // The model has no reference to this client or the decision endpoint.
    const operatorRequest = { decision: 'confirm' }
    const path = 'assistant/proposals/' + draft.response.proposal.id + '/decision'
    const confirmed = await mario('POST', path, operatorRequest)
    assert.equal(confirmed.status, 200)
    assert.equal(confirmed.data.status, 'confirmed')
    const after = (await mario('GET', 'settings')).data
    assert.deepEqual(after, { ...before, ...expected, version: before.version + 1 })
    console.log('Fixture operator confirmed. Verified both prices and all unchanged fields.', confirmed.data)

    const failure = await turn(mario, 'Inspect order M-9999.')
    assert.equal(failure.response.outcome, 'failed')
    assert.equal(failure.response.trace.result.code, 'ORDER_NOT_FOUND')

    if (process.argv.includes('--save')) {
      const dir = new URL('../../../docs/traces/', import.meta.url)
      await mkdir(dir, { recursive: true })
      const traces = {
        diagnosis: { restaurant: 'sakura', ...diagnosis },
        confirmed: { restaurant: 'marios', ...draft, fixtureOperator: operatorRequest,
          outcome: confirmed.data, verifiedPickupMinimumCents: after.pickupMinimumCents, onlyExpectedChanges: true },
        failure: { restaurant: 'marios', ...failure },
      }
      for (const [name, trace] of Object.entries(traces)) {
        await writeFile(new URL(name + '.json', dir), JSON.stringify(trace, null, 2) + '\n')
      }
    }
  } finally {
    await connection.close()
  }
})
console.log('Three real-model scenarios passed. The isolated database was removed.')
