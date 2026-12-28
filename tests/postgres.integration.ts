import { createHash } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  apiTokens, customers, menuItems, openingHours, openDatabase,
  orderEvents, orderItems, orders, proposals, quoteItems, quotes, restaurants,
  settings, settingsRow, storedOrder, type Database,
} from '@odyssey/db'
import { openTestDatabase, withFixtures } from '../packages/db/scripts/sandbox'
import { migrateDatabase } from '../packages/db/scripts/migrate'
import { seedDemo } from '../packages/db/scripts/seed'

let connection: ReturnType<typeof openDatabase>

beforeAll(async () => {
  connection = await openTestDatabase()
  await migrateDatabase(connection.db) // a second run must be safe
}, 30_000)

afterAll(async () => { await connection?.close() })

// Seed inside a transaction per test. Roll back even on success, without deleting other data.
async function withDemo(check: (db: Database) => Promise<void>) {
  await withFixtures(connection.db, check)
}

// Each rejected statement needs its own savepoint so we can keep querying afterwards.
async function rejects(db: Database, code: string, action: (tx: Database) => Promise<unknown>) {
  await expect(db.transaction(action)).rejects.toMatchObject({ cause: { code } })
}

it('rolls back a group of writes when a later operation fails', async () => {
  const db = connection.db
  await expect(db.transaction(async tx => {
    await tx.insert(restaurants).values({ id: 'rollback-probe', name: 'Temporary' })
    throw new Error('Simulate a failed operation')
  })).rejects.toThrow('Simulate a failed operation')
  expect(await db.select().from(restaurants).where(eq(restaurants.id, 'rollback-probe'))).toHaveLength(0)
})

it('loads two distinct configurations and re-seeds without undoing edits', () => withDemo(async db => {
  const rows = await db.select().from(settings).orderBy(settings.restaurantId)
  expect(rows).toMatchObject([
    { restaurantId: 'marios', autoAccept: true, deliveryEnabled: true, preparationMinutes: 20 },
    { restaurantId: 'sakura', autoAccept: false, deliveryEnabled: false, preparationMinutes: 35 },
  ])
  expect(await db.select().from(customers)).toHaveLength(4)
  expect(await db.select().from(menuItems)).toHaveLength(6)
  await db.update(settings).set({ deliveryFeeCents: 425 }).where(eq(settings.restaurantId, 'marios'))
  expect(await seedDemo(db)).toEqual([])
  expect((await db.select().from(settings).where(eq(settings.restaurantId, 'marios')))[0]?.deliveryFeeCents).toBe(425)
  expect(await db.select().from(orders)).toHaveLength(5)
}))

it('maps each demo token hash to just one restaurant', () => withDemo(async db => {
  for (const id of ['marios', 'sakura']) {
    const tokenHash = createHash('sha256').update('demo-' + id).digest('hex')
    expect(await db.select().from(apiTokens).where(eq(apiTokens.tokenHash, tokenHash)))
      .toEqual([{ restaurantId: id, tokenHash }])
  }
}))

it('stores an overnight window, a closed day and one window per day', () => withDemo(async db => {
  const windows = await db.select().from(openingHours).where(eq(openingHours.restaurantId, 'sakura'))
  expect(windows.find(row => row.weekday === 5)).toMatchObject({ opens: 1080, closes: 120 })
  expect(windows.find(row => row.weekday === 1)).toBeUndefined()
  await rejects(db, '23505', tx => tx.insert(openingHours).values({ restaurantId: 'sakura', weekday: 5, opens: 400, closes: 500 }))
  await rejects(db, '23514', tx => tx.insert(openingHours).values({ restaurantId: 'sakura', weekday: 1, opens: 600, closes: 600 }))
}))

it('rejects invalid settings and preserves the previous values', () => withDemo(async db => {
  const owner = eq(settings.restaurantId, 'marios')
  const [before] = await db.select().from(settings).where(owner)
  expect(settingsRow.safeParse({ ...before, timezone: 'Nowhere/Atlantis' }).success).toBe(false)
  expect(settingsRow.safeParse({ ...before, deliveryFeeCents: 0.5 }).success).toBe(false)
  await rejects(db, '23514', tx => tx.update(settings).set({ deliveryFeeCents: -1, autoAccept: false }).where(owner))
  expect(await db.select().from(settings).where(owner)).toEqual([before])
}))

it('rejects cross-restaurant links for customers, menu lines, orders and proposals', () => withDemo(async db => {
  await rejects(db, '23503', tx => tx.update(orders).set({ customerId: 'sam' }).where(eq(orders.restaurantId, 'marios')))
  await rejects(db, '23503', tx => tx.insert(quoteItems).values({
    restaurantId: 'marios', quoteId: 'Q-M-1001', menuItemId: 'roll', itemName: 'Roll', unitPriceCents: 1100, quantity: 1,
  }))
  await rejects(db, '23503', tx => tx.insert(orderEvents).values({
    restaurantId: 'marios', orderId: 'S-2003', version: 2, fromStatus: 'pending', toStatus: 'accepted',
  }))
  await rejects(db, '23503', tx => tx.insert(proposals).values({
    id: 'wrong-store', kind: 'order_action', orderId: 'S-2003', changes: { action: 'cancel' },
    restaurantId: 'marios', expectedVersion: 1,
  }))
}))

it('keeps quoted and purchased prices when the menu is renamed and repriced', () => withDemo(async db => {
  await db.update(menuItems).set({ name: 'New pizza', priceCents: 1800 })
    .where(and(eq(menuItems.restaurantId, 'marios'), eq(menuItems.id, 'pizza')))
  const snapshot = { itemName: 'Margherita', quantity: 2, unitPriceCents: 1200 }
  expect(await db.select().from(quoteItems).where(eq(quoteItems.quoteId, 'Q-M-1001'))).toMatchObject([snapshot])
  expect(await db.select().from(orderItems).where(eq(orderItems.orderId, 'M-1001'))).toMatchObject([snapshot])
  expect(await db.select().from(orders).where(eq(orders.id, 'M-1001')))
    .toMatchObject([{ subtotalCents: 2400, deliveryFeeCents: 300, totalCents: 2700 }])
}))

it('keeps all sample totals and ordered histories consistent with their orders', () => withDemo(async db => {
  const receipts = await db.select().from(orders)
  expect(receipts).toHaveLength(5)
  for (const record of receipts) {
    const order = storedOrder.parse(record)
    const lines = await db.select().from(orderItems).where(and(
      eq(orderItems.restaurantId, order.restaurantId), eq(orderItems.orderId, order.id),
    ))
    expect(lines.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0)).toBe(order.subtotalCents)
    expect(order.totalCents).toBe(order.subtotalCents + order.deliveryFeeCents)
    const history = await db.select().from(orderEvents).where(and(
      eq(orderEvents.restaurantId, order.restaurantId), eq(orderEvents.orderId, order.id),
    )).orderBy(orderEvents.version)
    expect(history).toHaveLength(order.version)
    history.forEach((event, i) => {
      expect(event.version).toBe(i + 1)
      expect(event.fromStatus).toBe(history[i - 1]?.toStatus ?? null)
    })
    expect(history.at(-1)?.toStatus).toBe(order.status)
  }
}))

it('rejects invalid quantities, pickup fees and mismatched totals', () => withDemo(async db => {
  await rejects(db, '23514', tx => tx.update(orderItems).set({ quantity: 0 }).where(eq(orderItems.orderId, 'M-1001')))
  await rejects(db, '23514', tx => tx.update(orders).set({ totalCents: 1 }).where(eq(orders.id, 'M-1001')))
  await rejects(db, '23514', tx => tx.update(quotes).set({
    deliveryFeeCents: 100, totalCents: sql`${quotes.subtotalCents} + 100`,
  }).where(eq(quotes.fulfillment, 'pickup')))
}))

it('allows a retry key at another restaurant but rejects reuse at the same one', () => withDemo(async db => {
  await db.update(orders).set({ idempotencyKey: 'seed-M-1001' }).where(eq(orders.id, 'S-2001'))
  await rejects(db, '23505', tx => tx.update(orders).set({ idempotencyKey: 'seed-M-1001' }).where(eq(orders.id, 'M-1002')))
}))
