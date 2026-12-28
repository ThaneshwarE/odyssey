import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { and, eq, sql } from 'drizzle-orm'
import { menuItems, orders, orderEvents, orderItems, quotes, type Database } from '@odyssey/db'
import { openTestDatabase, withFixtures } from '../packages/db/scripts/sandbox'
import { createApp } from '../apps/api/src/index'

let connection: Awaited<ReturnType<typeof openTestDatabase>>
beforeAll(async () => { connection = await openTestDatabase() }, 30_000)
afterAll(async () => { await connection?.close() })

const pizza = { menuItemId: 'pizza', quantity: 1 }
const soda = { menuItemId: 'soda', quantity: 1 }
const cart = { customerId: 'alex', fulfillment: 'delivery', items: [pizza, soda] }
const sushi = { customerId: 'sam', fulfillment: 'pickup', items: [{ menuItemId: 'roll', quantity: 1 }] }
const owner = eq(orders.restaurantId, 'marios')

function client(db: Database, token = 'demo-marios') {
  let now = '2026-07-10T16:00:00Z'
  const app = createApp(() => new Date(now), () => ({ db, close: async () => {} }))
  async function request(path: string, body?: unknown, key?: string) {
    const headers = new Headers({ 'content-type': 'application/json' })
    if (token) headers.set('authorization', 'Bearer ' + token)
    if (key) headers.set('Idempotency-Key', key)
    const res = await app.request('/api/' + path, {
      method: body === undefined ? 'GET' : path === 'settings' ? 'PATCH' : 'POST',
      headers, body: JSON.stringify(body),
    }, { DATABASE_URL: 'test-transaction' })
    return { status: res.status, data: await res.json() }
  }
  return {
    request,
    time: (value: string) => { now = value },
    quote: (body: unknown = cart) => request('quotes', body),
    submit: (quoteId: string, key = 'retry-1', notes = '') => request('orders', { quoteId, notes }, key),
    patch: (changes: unknown, expectedVersion = 1) => request('settings', { changes, expectedVersion }),
  }
}

function example(check: (db: Database, api: ReturnType<typeof client>) => Promise<void>) {
  return withFixtures(connection.db, db => check(db, client(db)))
}

it('persists a priced receipt, lines and exactly one creation event, then replays after closing', () =>
  example(async (db, api) => {
    const q = await api.quote()
    expect(q).toMatchObject({ status: 201, data: { subtotalCents: 1700, deliveryFeeCents: 300, totalCents: 2000,
      fulfillAt: '2026-07-10T16:20:00.000Z' } })
    api.time('2026-07-10T16:04:00Z')
    const result = await api.submit(q.data.id)
    expect(result).toMatchObject({ status: 201, data: { status: 'accepted', version: 1,
      totalCents: 2000, fulfillAt: '2026-07-10T16:24:00.000Z', replayed: false } })
    expect(result.data).not.toHaveProperty('requestFingerprint')
    expect(result.data.items[0]).not.toHaveProperty('restaurantId')
    api.time('2026-07-10T22:00:00Z')
    const retry = await api.submit(q.data.id)
    expect(retry).toMatchObject({ status: 200, data: { id: result.data.id, replayed: true } })
    expect((await api.submit(q.data.id, 'retry-1', 'new notes')).data.code).toBe('RETRY_CONFLICT')
    expect((await api.submit(q.data.id, 'retry-2')).data.code).toBe('QUOTE_USED')
    expect(await db.select().from(orders).where(eq(orders.quoteId, q.data.id))).toHaveLength(1)
    expect(await db.select().from(orderEvents).where(eq(orderEvents.orderId, result.data.id)))
      .toMatchObject([{ fromStatus: null, toStatus: 'accepted', version: 1 }])
    await db.update(menuItems).set({ name: 'Changed', priceCents: 999 }).where(eq(menuItems.id, 'pizza'))
    const saved = await db.select().from(orderItems).where(eq(orderItems.orderId, result.data.id))
    expect(saved).toHaveLength(2)
    expect(saved.find(line => line.menuItemId === 'pizza')).toMatchObject({ itemName: 'Margherita', unitPriceCents: 1350 })
  }))

it('keeps delivery fees out of the minimum and applies pickup rules independently', () =>
  example(async (_db, api) => {
    expect(await api.quote({ ...cart, items: [pizza] })).toMatchObject({ status: 422, data: {
      code: 'MINIMUM_UNMET', details: { subtotalCents: 1350, minimumCents: 1500 },
    } })
    const pickup = { ...cart, fulfillment: 'pickup' }
    expect((await api.quote({ ...pickup, items: [soda] })).data.code).toBe('MINIMUM_UNMET')
    expect((await api.quote({ ...pickup, items: [pizza] })).data).toMatchObject({ totalCents: 1350, deliveryFeeCents: 0 })
    await api.patch({ pickupEnabled: false })
    expect((await api.quote(pickup)).data.code).toBe('PICKUP_DISABLED')
    expect((await api.quote()).status).toBe(201)
  }))

it('rejects bad quantities, duplicates, unavailable items, client prices and client statuses', () =>
  example(async (db, api) => {
    for (const quantity of [0, -2, 1.5, '2']) {
      expect((await api.quote({ ...cart, items: [{ ...pizza, quantity }] })).status).toBe(400)
    }
    expect((await api.quote({ ...cart, items: [] })).status).toBe(400)
    expect((await api.quote({ ...cart, items: [pizza, pizza] })).data.code).toBe('DUPLICATE_ITEM')
    expect((await api.quote({ ...cart, items: [{ ...pizza, unitPriceCents: 1 }] })).status).toBe(400)
    expect((await api.quote({ ...cart, totalCents: 1 })).status).toBe(400)
    expect((await api.quote({ ...cart, items: [{ ...pizza, menuItemId: 'tiramisu' }] })).data.code).toBe('ITEM_UNAVAILABLE')
    expect((await api.request('orders', { quoteId: 'x', status: 'completed' }, 'k')).status).toBe(400)
    expect((await api.request('orders', { quoteId: 'x' })).status).toBe(400)
    expect(await db.select().from(quotes)).toHaveLength(5)
  }))

it.each([
  [{ acceptingOrders: false }, 'ORDERS_DISABLED'],
  [{ deliveryEnabled: false }, 'DELIVERY_DISABLED'],
  [{ deliveryMinimumCents: 1701 }, 'MINIMUM_UNMET'],
  [{ weeklyHours: [] }, 'CLOSED'],
  [{ timezone: 'Asia/Tokyo' }, 'CLOSED'],
  [{ preparationMinutes: 240 }, 'CLOSED'],
] as const)('rechecks changed settings %j at checkout', (changes, code) => example(async (db, api) => {
  const q = await api.quote()
  expect((await api.patch(changes)).status).toBe(200)
  expect(await api.submit(q.data.id)).toMatchObject({ status: 422, data: { code } })
  expect(await db.select().from(orders).where(owner)).toHaveLength(2)
}))

it('rechecks a disabled menu item and the closing boundary even on a previously eligible quote', () =>
  example(async (db, api) => {
    const q = await api.quote()
    await db.update(menuItems).set({ available: false }).where(eq(menuItems.id, 'soda'))
    expect((await api.submit(q.data.id)).data.code).toBe('ITEM_UNAVAILABLE')
    api.time('2026-07-10T19:40:00Z')
    expect((await api.submit(q.data.id)).data.code).toBe('CLOSED')
    expect(await db.select().from(orders).where(owner)).toHaveLength(2)
  }))

it.each(['fee increase', 'menu discount'])('requires review after a %s and accepts a new quote', change =>
  example(async (db, api) => {
    const q = await api.quote()
    if (change === 'fee increase') await api.patch({ deliveryFeeCents: 350 })
    else await db.update(menuItems).set({ priceCents: 1250 }).where(eq(menuItems.id, 'pizza'))
    const updated = change === 'fee increase' ? 2050 : 1900
    expect(await api.submit(q.data.id)).toMatchObject({ status: 409, data: {
      code: 'QUOTE_CHANGED', details: { quotedTotalCents: 2000, currentTotalCents: updated },
    } })
    expect(await db.select().from(orders).where(owner)).toHaveLength(2)
    const fresh = await api.quote()
    expect(await api.submit(fresh.data.id)).toMatchObject({ status: 201, data: { totalCents: updated } })
  }))

it('uses current auto-accept, preserves omitted settings, and rejects invalid or stale patches atomically', () =>
  example(async (_db, api) => {
    const q = await api.quote()
    const { data: before } = await api.request('settings')
    const changed = await api.patch({ autoAccept: false, preparationMinutes: 30 })
    expect(changed.data).toEqual({ ...before, autoAccept: false, preparationMinutes: 30, version: 2 })
    const window = { weekday: 5, opens: 1080, closes: 120 }
    for (const bad of [{ weeklyHours: [window, window] }, { timezone: 'X/Bad' }, { deliveryFeeCents: -1 }]) {
      expect((await api.patch({ ...bad, acceptingOrders: false }, 2)).status).toBe(400)
    }
    expect((await api.patch({ acceptingOrders: false }, 1)).status).toBe(409)
    expect((await api.request('settings')).data).toEqual(changed.data)
    expect((await api.submit(q.data.id)).data).toMatchObject({ status: 'pending', fulfillAt: '2026-07-10T16:30:00.000Z' })
  }))

it('blocks untrusted identities and keeps both restaurants separate at every new route', () =>
  example(async (db, api) => {
    expect((await client(db, '').request('settings')).status).toBe(401)
    expect((await client(db, 'fake').quote()).status).toBe(401)
    expect((await api.quote({ ...cart, restaurantId: 'sakura' })).status).toBe(400)
    expect((await api.quote({ ...cart, customerId: 'sam' })).status).toBe(404)
    expect((await api.quote({ ...cart, items: sushi.items })).data.code).toBe('ITEM_UNAVAILABLE')
    expect((await api.patch({ restaurantId: 'sakura', acceptingOrders: false })).status).toBe(400)
    const q = await api.quote()
    const other = client(db, 'demo-sakura')
    other.time('2026-07-10T23:15:00Z') // Saturday 00:15 in Lisbon, Friday's window
    expect((await other.submit(q.data.id)).status).toBe(404)
    expect((await other.quote({ ...sushi, fulfillment: 'delivery' })).data.code).toBe('DELIVERY_DISABLED')
    const pickup = await other.quote(sushi)
    expect(await other.submit(pickup.data.id)).toMatchObject({ status: 201, data: { status: 'pending', totalCents: 1100 } })
    expect((await api.submit(q.data.id)).status).toBe(201)
    expect(await db.select().from(orders).where(and(owner, eq(orders.quoteId, q.data.id)))).toHaveLength(1)
  }))

it('replaces the weekly schedule and preserves the other nine settings', () =>
  example(async (_db, api) => {
    const before = (await api.request('settings')).data
    const weeklyHours = [{ weekday: 5, opens: 1080, closes: 120 }]
    const patched = await api.patch({ weeklyHours })
    expect(patched.data).toEqual({ ...before, version: 2, weeklyHours })
    api.time('2026-07-10T23:39:00Z') // ready Saturday 01:59 in Rome
    expect((await api.quote()).status).toBe(201)
    api.time('2026-07-10T23:40:00Z')
    expect((await api.quote()).data.code).toBe('CLOSED')
  }))

it('rolls back the receipt and lines if saving the creation event fails', () =>
  example(async (db, api) => {
    const q = await api.quote()
    await db.execute(sql`alter table order_events add constraint simulate_failure check (false) not valid`)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await api.submit(q.data.id)
      expect(result).toMatchObject({ status: 500, data: { code: 'INTERNAL_ERROR' } })
      expect(log).toHaveBeenCalledOnce()
    } finally {
      log.mockRestore()
    }
    expect(await db.select().from(orders).where(eq(orders.quoteId, q.data.id))).toHaveLength(0)
    expect(await db.select().from(orderItems)).toHaveLength(7)
  }))
