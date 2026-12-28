// Local fixtures for practising order management, even outside opening hours.
// No app endpoint, checkout rule, or restaurant configuration is changed.
import { createHash, randomUUID } from 'node:crypto'
import { localUrl } from './local'
import {
  applyOrderAction, customers, databaseName, listMenu, listOrders, loadSettings, openDatabase,
  orderEvents, orderItems, orders, quoteItems, quotes,
} from '../src/index'

const cases = [
  ['Ava Brooks',   1, 2, 'pickup',   [], 'Pack the drinks separately.'],
  ['Leo Diaz',     2, 1, 'delivery', [], 'Ring the doorbell.'],
  ['Maya Singh',   1, 0, 'pickup',   ['accept'], 'No cutlery, thanks.'],
  ['Noah Kim',     3, 2, 'delivery', ['accept'], 'Call on arrival.'],
  ['Iris Chen',    2, 0, 'pickup',   ['accept', 'start_preparing'], 'Extra napkins, please.'],
  ['Owen Taylor',  2, 3, 'pickup',   ['accept', 'start_preparing', 'mark_ready'], 'Picking up at the counter.'],
] as const

async function addBatch() {
  const url = localUrl('dev')
  if (await databaseName(url) !== 'odyssey_dev') throw new Error('Unexpected database')
  const conn = openDatabase(url)
  try {
    const result = await conn.db.transaction(async tx => {
      const added = []
      for (const [restaurantId, prefix, primary, side, base] of [
        ['marios', 'M-', 'pizza', 'soda', 1100], ['sakura', 'S-', 'roll', 'miso', 2100],
      ] as const) {
        const config = await loadSettings(tx, restaurantId)
        const menu = await listMenu(tx, restaurantId)
        const existing = await listOrders(tx, restaurantId)
        let seq = existing.reduce<number>((max, row) => row.id.startsWith(prefix) && /^\d+$/.test(row.id.slice(2))
          ? Math.max(max, Number(row.id.slice(2))) : max, base)
        for (const [i, [name, mainQty, sideQty, method, actions, note]] of cases.entries()) {
          const id = prefix + (++seq)
          const customerId = 'practice-' + i
          await tx.insert(customers).values({ restaurantId, id: customerId, name }).onConflictDoNothing()
          const fulfillment: 'delivery' | 'pickup' = method === 'delivery' && config.deliveryEnabled ? 'delivery' : 'pickup'
          const lines = [primary, side].map((key, index) => {
            const item = menu.find(m => m.id === key)
            if (!item) throw new Error('Missing demo menu item')
            return { restaurantId, menuItemId: key, itemName: item.name, unitPriceCents: item.priceCents,
              quantity: index ? sideQty : mainQty }
          }).filter(line => line.quantity > 0)
          const subtotalCents = lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0)
          const deliveryFeeCents = fulfillment === 'delivery' ? config.deliveryFeeCents : 0
          const time = (offset: number) => new Date(start + (offset - 3 * i) * 60000)
          const receipt = { restaurantId, customerId, fulfillment, subtotalCents, deliveryFeeCents,
            totalCents: subtotalCents + deliveryFeeCents, createdAt: time(0), fulfillAt: time(config.preparationMinutes) }
          const quoteId = randomUUID()
          const notes = 'Practice order. ' + (method === fulfillment ? note : 'Pickup at the counter.')
          const requestFingerprint = createHash('sha256').update(JSON.stringify({ quoteId, notes })).digest('hex')
          await tx.insert(quotes).values({ ...receipt, id: quoteId })
          await tx.insert(quoteItems).values(lines.map(line => ({ ...line, quoteId })))
          await tx.insert(orders).values({ ...receipt, id, quoteId, notes, requestFingerprint,
            idempotencyKey: 'practice-' + quoteId, status: 'pending' })
          await tx.insert(orderItems).values(lines.map(line => ({ ...line, orderId: id })))
          await tx.insert(orderEvents).values({ restaurantId, orderId: id, version: 1, toStatus: 'pending', createdAt: time(0) })
          let status = 'pending'
          for (const [step, action] of actions.entries()) {
            const updated = await applyOrderAction(tx, restaurantId, id, { action, expectedVersion: step + 1 }, () => time(step + 1))
            status = updated.status
          }
          added.push({ id, name, fulfillment, status })
        }
      }
      return added
    })
    console.table(result)
    console.log('Added 12 practice orders. Refresh the Orders tab and select Active.')
  } finally {
    await conn.close()
  }
}

const start = Date.now()
addBatch().catch(error => {
  console.error('Could not add practice orders. Check that Open Odyssey is running.', error.cause?.code ?? error.code ?? '')
  process.exitCode = 1
})
