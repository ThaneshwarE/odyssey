import { setTimeout as wait } from 'node:timers/promises'
import { sql, type SQL } from 'drizzle-orm'
import { expect, it } from 'vitest'
import { openDatabase, type Database } from '@odyssey/db'
import { withConcurrentDatabase } from '../packages/db/scripts/concurrent'
import { operator } from '../apps/api/scripts/operator'

async function backendPid(db: Database) {
  const [row] = await db.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
  return row!.pid
}

type Response = Awaited<ReturnType<ReturnType<typeof operator>>>

// Use an independent transaction to hold the target row. Only release it once
// PostgreSQL confirms both sessions have outstanding lock waits.
async function race(
  gate: Database, lock: SQL, ids: number[], start: () => Promise<Response[]>,
) {
  let pending: Promise<Response[]> | undefined
  let overlap = false
  await gate.transaction(async tx => {
    await tx.execute(lock)
    pending = start()
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      const [row] = await tx.execute<{ blocked: boolean }>(sql`
        select cardinality(pg_blocking_pids(${ids[0]}::int)) > 0
           and cardinality(pg_blocking_pids(${ids[1]}::int)) > 0 as blocked`)
      if (row?.blocked) { overlap = true; break }
      await wait(15)
    }
  })
  const results = await pending!
  expect(overlap, 'Both PostgreSQL writers must overlap').toBe(true)
  return results
}

it('prevents lost updates to orders and settings across real concurrent requests', async () => {
  await withConcurrentDatabase(async url => {
    const gate = openDatabase(url)
    const left = openDatabase(url)
    const right = openDatabase(url)
    try {
      const ids = await Promise.all([backendPid(left.db), backendPid(right.db)])
      expect(ids[0]).not.toEqual(ids[1])
      const a = operator(left.db)
      const b = operator(right.db)
      const path = 'orders/S-2003'
      const reads = await Promise.all([a('GET', path), b('GET', path)])
      expect(reads.map(r => r.data.version)).toEqual([1, 1])

      const changes = await race(gate.db,
        sql`select id from orders where restaurant_id='sakura' and id='S-2003' for update`,
        ids, () => Promise.all([
          a('POST', path + '/actions/accept', { expectedVersion: 1 }),
          b('POST', path + '/actions/reject', { expectedVersion: 1 }),
        ]))
      expect(changes.map(r => r.status).sort()).toEqual([200, 409])
      expect(changes.find(r => r.status === 409)?.data).toMatchObject({
        code: 'VERSION_CONFLICT', details: { expectedVersion: 1, currentVersion: 2 },
      })
      const winner = changes[0]!.status === 200 ? 'accepted' : 'rejected'
      const actual = await operator(gate.db)('GET', path)
      expect(actual.data).toMatchObject({ version: 2, status: winner, history: [
        { version: 1, fromStatus: null, toStatus: 'pending' },
        { version: 2, fromStatus: 'pending', toStatus: winner },
      ] })

      const configs = await Promise.all([a('GET', 'settings'), b('GET', 'settings')])
      expect(configs.map(r => r.data.version)).toEqual([1, 1])
      const edits = [
        { deliveryFeeCents: 400, weeklyHours: [{ weekday: 1, opens: 720, closes: 820 }] },
        { deliveryFeeCents: 900, weeklyHours: [{ weekday: 4, opens: 900, closes: 990 }] },
      ]
      const settingsRace = await race(gate.db,
        sql`select restaurant_id from restaurant_settings where restaurant_id='sakura' for update`,
        ids, () => Promise.all([
          a('PATCH', 'settings', { expectedVersion: 1, changes: edits[0] }),
          b('PATCH', 'settings', { expectedVersion: 1, changes: edits[1] }),
        ]))
      expect(settingsRace.map(r => r.status).sort()).toEqual([200, 409])
      expect(settingsRace.find(r => r.status === 409)?.data).toMatchObject({
        code: 'VERSION_CONFLICT', details: { expectedVersion: 1, currentVersion: 2 },
      })
      const saved = await operator(gate.db)('GET', 'settings')
      expect(saved.data).toEqual({ ...configs[0]!.data, ...edits[settingsRace[0]!.status === 200 ? 0 : 1], version: 2 })

      // Simultaneous retries on the same quote must converge on one committed receipt.
      const marioA = operator(left.db, 'demo-marios')
      const marioB = operator(right.db, 'demo-marios')
      const quote = await marioA('POST', 'quotes', {
        customerId: 'alex', fulfillment: 'delivery', items: [{ menuItemId: 'pizza', quantity: 2 }],
      })
      expect(quote.status).toBe(201)
      const quoteId = quote.data.id
      const retries = await race(gate.db,
        sql`select id from quotes where restaurant_id='marios' and id=${quoteId} for update`,
        ids, () => Promise.all([
          marioA('POST', 'orders', { quoteId }, 'same-key'),
          marioB('POST', 'orders', { quoteId }, 'same-key'),
        ]))
      expect(retries.map(r => r.status).sort()).toEqual([200, 201])
      expect(retries[0]!.data.id).toBe(retries[1]!.data.id)
      const [counts] = await gate.db.execute(sql`
        select count(distinct o.id)::int as receipts, count(e.version)::int as events
        from orders o join order_events e on o.restaurant_id = e.restaurant_id and o.id = e.order_id
        where o.restaurant_id = 'marios' and o.quote_id = ${quoteId}`)
      expect(counts).toEqual({ receipts: 1, events: 1 })

      // Different quotes lock different rows. The unique restaurant/key pair
      // still has to arbitrate a simultaneous purchase with changed input.
      const quotes = await Promise.all([1, 2].map(quantity => marioA('POST', 'quotes', {
        customerId: 'alex', fulfillment: 'pickup', items: [{ menuItemId: 'pizza', quantity }],
      })))
      const [first, second] = quotes.map(q => q.data.id)
      const competing = await race(gate.db,
        sql`select id from quotes where restaurant_id='marios' and id in (${first}, ${second}) for update`,
        ids, () => Promise.all([
          marioA('POST', 'orders', { quoteId: first }, 'shared-key'),
          marioB('POST', 'orders', { quoteId: second }, 'shared-key'),
        ]))
      expect(competing.map(r => r.status).sort()).toEqual([201, 409])
      expect(competing.find(r => r.status === 409)?.data.code).toBe('RETRY_CONFLICT')
      const purchased = competing.find(r => r.status === 201)!.data
      const savedOrders = await gate.db.execute(sql`
        select o.id, o.quote_id, e.version from orders o
        join order_events e on e.restaurant_id=o.restaurant_id and e.order_id=o.id
        where o.restaurant_id='marios' and o.quote_id in (${first}, ${second})`)
      expect([...savedOrders]).toEqual([{ id: purchased.id, quote_id: purchased.quoteId, version: 1 }])

      // Two operators see the same pending proposal and both click Confirm.
      const agent = operator(gate.db, 'demo-marios', async () => ({
        name: 'propose_order_action', arguments: { orderId: 'M-1002', action: 'cancel' },
      }))
      const draft = await agent('POST', 'assistant/chat', { message: 'Cancel order M-1002' })
      const proposalId = draft.data.proposal.id
      const decision = 'assistant/proposals/' + proposalId + '/decision'
      const confirmations = await race(gate.db,
        sql`select id from agent_proposals where restaurant_id='marios' and id=${proposalId} for update`,
        ids, () => Promise.all([
          marioA('POST', decision, { decision: 'confirm' }),
          marioB('POST', decision, { decision: 'confirm' }),
        ]))
      expect(confirmations.map(r => r.status).sort()).toEqual([200, 409])
      expect(confirmations.find(r => r.status === 409)?.data.code).toBe('PROPOSAL_CLOSED')
      expect((await agent('GET', 'orders/M-1002')).data).toMatchObject({
        status: 'cancelled', version: 2, history: [{ toStatus: 'accepted' }, { toStatus: 'cancelled' }],
      })
    } finally {
      await Promise.all([left.close(), right.close(), gate.close()])
    }
  })
}, 30_000)
