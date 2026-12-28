import assert from 'node:assert/strict'
import { openTestDatabase, withFixtures } from '../../../packages/db/scripts/sandbox'
import { createApp } from '../src/index'

// Exercise the same Hono routes as the browser, at a fixed time, without leaving orders behind.
const connection = await openTestDatabase()
try {
  await withFixtures(connection.db, async db => {
    const clock = () => new Date('2026-07-10T16:00:00Z')
    const app = createApp(clock, () => ({ db, close: async () => {} }))
    async function request(path: string, body: unknown, expectedStatus: number) {
      const res = await app.request('/api/' + path, {
        method: path === 'settings' ? 'PATCH' : 'POST',
        headers: { authorization: 'Bearer demo-marios', 'content-type': 'application/json', 'idempotency-key': 'demo-1' },
        body: JSON.stringify(body),
      }, { DATABASE_URL: 'test-transaction' })
      const result = await res.json()
      assert.equal(res.status, expectedStatus, JSON.stringify(result))
      return result
    }

    const pizza = { menuItemId: 'pizza', quantity: 1 }
    const cart = { customerId: 'alex', fulfillment: 'delivery', items: [pizza] }
    console.log('1. One pizza costs 1350 cents. Delivery requires 1500 cents in food.')
    console.log(await request('quotes', cart, 422))
    cart.items.push({ menuItemId: 'soda', quantity: 1 })
    const quote = await request('quotes', cart, 201)
    console.log('2. Add a soda. Review the quote in cents.', quote)
    await request('settings', { expectedVersion: 1, changes: { deliveryFeeCents: 350 } }, 200)
    console.log('3. The fee changed before checkout. No order was created.')
    console.log(await request('orders', { quoteId: quote.id }, 409))
    const fresh = await request('quotes', cart, 201)
    console.log('4. Review a fresh quote. Total in cents:', fresh.totalCents)
    const order = await request('orders', { quoteId: fresh.id }, 201)
    console.log('5. Submitted order:', order.id, order.status, order.totalCents)
    const retry = await request('orders', { quoteId: fresh.id }, 200)
    assert.equal(retry.id, order.id)
    console.log('6. Retry returned the same order:', retry.id)
  })
  console.log('Rolled back the demo. No development data was changed.')
} finally {
  await connection.close()
}
