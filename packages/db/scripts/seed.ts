import { createHash } from 'node:crypto'
import type { Database } from '../src/index'
import {
  apiTokens, customers, menuItems, openingHours, orderEvents, orderItems,
  orders, quotes, quoteItems, restaurants, settings,
} from '../src/schema'
import { customerRow, menuRow, openingRow, settingsRow } from '../src/validation'

// These are intentionally public demo identifiers. Real tokens must never be fixtures.
export const demoRestaurants = [
  {
    id: 'marios', name: "Mario's Pizza", token: 'demo-marios',
    config: {
      acceptingOrders: true, pickupEnabled: true, deliveryEnabled: true,
      timezone: 'Europe/Rome', preparationMinutes: 20, autoAccept: true,
      pickupMinimumCents: 500, deliveryMinimumCents: 1500, deliveryFeeCents: 300,
    },
    hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, opens: 600, closes: 1320 })),
    menu: [
      { id: 'pizza', name: 'Margherita', priceCents: 1350 },
      { id: 'soda', name: 'Lemon soda', priceCents: 350 },
      { id: 'tiramisu', name: 'Tiramisu', priceCents: 600, available: false },
    ],
    customers: [{ id: 'alex', name: 'Alex Chen' }, { id: 'nina', name: 'Nina Patel' }],
  },
  {
    id: 'sakura', name: 'Sakura Sushi', token: 'demo-sakura',
    config: {
      acceptingOrders: true, pickupEnabled: true, deliveryEnabled: false,
      timezone: 'Europe/Lisbon', preparationMinutes: 35, autoAccept: false,
      pickupMinimumCents: 1000, deliveryMinimumCents: 2500, deliveryFeeCents: 500,
    },
    // Monday has no opening window. Friday and Saturday run until 02:00 the next day.
    hours: [2, 3, 4, 5, 6, 7].map(weekday => ({
      weekday, opens: 1080, closes: weekday === 5 || weekday === 6 ? 120 : 1380,
    })),
    menu: [
      { id: 'roll', name: 'Salmon roll', priceCents: 1100 },
      { id: 'miso', name: 'Miso soup', priceCents: 400 },
      { id: 'bento', name: 'Bento box', priceCents: 1850, available: false },
    ],
    customers: [{ id: 'sam', name: 'Sam Lee' }, { id: 'zoe', name: 'Zoe Martin' }],
  },
]

type Status = typeof orders.$inferSelect.status
type Example = {
  restaurantId: string
  id: string
  customerId: string
  fulfillment: 'delivery' | 'pickup'
  placed: string
  fee: number
  lines: Array<[menuId: string, snapshotName: string, cents: number, quantity: number]>
  history: [Status, ...Status[]]
}

// Fixed instants and receipt prices make a clean install reproducible on any day.
const examples: Example[] = [
  {
    restaurantId: 'marios', id: 'M-1001', customerId: 'alex', fulfillment: 'delivery',
    placed: '2026-07-10T16:00:00Z', fee: 300,
    lines: [['pizza', 'Margherita', 1200, 2]],
    history: ['accepted', 'preparing', 'ready', 'completed'],
  },
  {
    restaurantId: 'marios', id: 'M-1002', customerId: 'nina', fulfillment: 'pickup',
    placed: '2026-07-11T17:10:00Z', fee: 0,
    lines: [['pizza', 'Margherita', 1350, 1], ['soda', 'Lemon soda', 350, 1]],
    history: ['accepted'],
  },
  {
    restaurantId: 'sakura', id: 'S-2001', customerId: 'sam', fulfillment: 'pickup',
    placed: '2026-07-10T23:15:00Z', fee: 0,
    lines: [['roll', 'Salmon roll', 1100, 1], ['miso', 'Miso soup', 400, 1]],
    history: ['pending', 'accepted', 'preparing', 'ready', 'completed'],
  },
  {
    restaurantId: 'sakura', id: 'S-2002', customerId: 'zoe', fulfillment: 'pickup',
    placed: '2026-07-11T18:00:00Z', fee: 0,
    lines: [['roll', 'Salmon roll', 1100, 2]],
    history: ['pending', 'cancelled'],
  },
  {
    restaurantId: 'sakura', id: 'S-2003', customerId: 'sam', fulfillment: 'pickup',
    placed: '2026-07-11T18:15:00Z', fee: 0,
    lines: [['roll', 'Salmon roll', 1100, 1]],
    history: ['pending'],
  },
]

const digest = (input: string) => createHash('sha256').update(input).digest('hex')

async function seedOrder(db: Database, sample: Example, minutes: number) {
  const { restaurantId, id, customerId, fulfillment, history } = sample
  const quoteId = 'Q-' + id
  const createdAt = new Date(sample.placed)
  const after = (offset: number) => new Date(createdAt.getTime() + offset * 60_000)
  const lines = sample.lines.map(([menuItemId, itemName, unitPriceCents, quantity]) =>
    ({ restaurantId, menuItemId, itemName, unitPriceCents, quantity }))
  const subtotalCents = lines.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0)
  const receipt = {
    restaurantId, customerId, fulfillment, subtotalCents, deliveryFeeCents: sample.fee,
    totalCents: subtotalCents + sample.fee,
  }
  await db.insert(quotes).values({ ...receipt, id: quoteId, createdAt: after(-1), fulfillAt: after(minutes - 1) })
  await db.insert(quoteItems).values(lines.map(line => ({ ...line, quoteId })))
  await db.insert(orders).values({
    ...receipt, id, quoteId, createdAt, fulfillAt: after(minutes),
    status: history.at(-1)!, version: history.length,
    idempotencyKey: 'seed-' + id, requestFingerprint: digest(JSON.stringify({ quoteId, notes: '' })),
  })
  await db.insert(orderItems).values(lines.map(line => ({ ...line, orderId: id })))
  await db.insert(orderEvents).values(history.map((toStatus, index) => ({
    restaurantId, orderId: id, version: index + 1, fromStatus: history[index - 1] ?? null,
    toStatus, createdAt: after(toStatus === 'completed' ? minutes + 5 : toStatus === 'ready' ? minutes : index * 2),
  })))
}

export async function seedDemo(db: Database) {
  return db.transaction(async tx => {
    const inserted: string[] = []
    for (const demo of demoRestaurants) {
      const { id: restaurantId, name } = demo
      const added = await tx.insert(restaurants).values({ id: restaurantId, name })
        .onConflictDoNothing().returning({ id: restaurants.id })
      // Treat a previously installed restaurant as user-owned. Never reset edits on startup.
      if (!added.length) continue
      await tx.insert(apiTokens).values({ restaurantId, tokenHash: digest(demo.token) })
      await tx.insert(settings).values(settingsRow.parse({ restaurantId, ...demo.config }))
      await tx.insert(openingHours).values(demo.hours.map(row => openingRow.parse({ restaurantId, ...row })))
      await tx.insert(menuItems).values(demo.menu.map(row => menuRow.parse({ restaurantId, ...row })))
      await tx.insert(customers).values(demo.customers.map(row => customerRow.parse({ restaurantId, ...row })))
      for (const sample of examples.filter(s => s.restaurantId === restaurantId)) {
        await seedOrder(tx, sample, demo.config.preparationMinutes)
      }
      inserted.push(restaurantId)
    }
    return inserted
  })
}
