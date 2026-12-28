import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import { customers, menuItems, type Database } from '@odyssey/db'
import { openTestDatabase, withFixtures } from '../packages/db/scripts/sandbox'
import { operator } from '../apps/api/scripts/operator'

let connection: Awaited<ReturnType<typeof openTestDatabase>>
beforeAll(async () => { connection = await openTestDatabase() }, 30_000)
afterAll(async () => { await connection?.close() })

function example(run: (db: Database) => Promise<void>) {
  return withFixtures(connection.db, run)
}

it('requires authentication for every management endpoint', () => example(async db => {
  const anonymous = operator(db, '')
  for (const [method, path] of [
    ['GET', 'restaurant'], ['GET', 'menu'], ['POST', 'menu'], ['PATCH', 'menu/roll'],
    ['GET', 'customers'], ['GET', 'customers/sam'], ['POST', 'customers'], ['PATCH', 'customers/sam'],
    ['GET', 'orders'], ['GET', 'orders/S-2003'], ['GET', 'orders/S-2003/history'],
    ['POST', 'orders/S-2003/actions/accept'],
  ] as const) {
    expect((await anonymous(method, path)).status, method + ' ' + path).toBe(401)
  }
}))

it('returns only scoped summaries, filters orders and protects customer and order history', () => example(async db => {
  const mario = operator(db, 'demo-marios')
  const sushi = operator(db)
  expect((await mario('GET', 'restaurant')).data).toEqual({ id: 'marios', name: "Mario's Pizza" })
  expect((await mario('GET', 'orders')).data).toMatchObject([{ id: 'M-1002' }, { id: 'M-1001' }])
  expect((await sushi('GET', 'orders?customerId=sam&status=pending')).data).toMatchObject([{ id: 'S-2003' }])
  expect((await mario('GET', 'orders?customerId=sam')).data).toEqual([])
  expect((await mario('GET', 'orders?status=unknown')).status).toBe(400)
  expect((await sushi('GET', 'orders?restaurantId=marios')).status).toBe(400)
  for (const path of ['customers/sam', 'orders/S-2003', 'orders/S-2003/history']) {
    expect((await mario('GET', path)).status).toBe(404)
  }
  expect((await mario('POST', 'orders/S-2003/actions/cancel', { expectedVersion: 1 })).status).toBe(404)
  expect((await sushi('GET', 'orders/S-2003')).data).toMatchObject({ status: 'pending', version: 1 })
  const detail = (await mario('GET', 'orders/M-1001')).data
  expect(detail.items).toMatchObject([{ unitPriceCents: 1200, itemName: 'Margherita', quantity: 2 }])
  expect(detail.allowedActions).toEqual([])
  for (const key of ['restaurantId', 'requestFingerprint', 'idempotencyKey']) {
    expect(JSON.stringify(detail)).not.toContain('"' + key + '"')
  }
}))

it('supports the complete lifecycle and history even when accepting new orders is disabled', () => example(async db => {
  const api = operator(db)
  const path = 'orders/S-2003'
  expect((await api('PATCH', 'settings', { expectedVersion: 1, changes: { acceptingOrders: false } })).status).toBe(200)
  const original = (await api('GET', path)).data
  expect(original.allowedActions).toEqual(['accept', 'reject', 'cancel'])
  const steps = [
    ['accept', 'accepted'], ['start_preparing', 'preparing'], ['mark_ready', 'ready'], ['complete', 'completed'],
  ] as const
  let current = original
  for (const [action, status] of steps) {
    const result = await api('POST', path + '/actions/' + action, { expectedVersion: current.version })
    expect(result.status).toBe(200)
    expect(result.data).toMatchObject({ status, version: current.version + 1, totalCents: original.totalCents, items: original.items })
    expect(result.data.history.at(-1)).toMatchObject({ fromStatus: current.status, toStatus: status, version: current.version + 1 })
    current = result.data
  }
  expect(current.allowedActions).toEqual([])
  expect(current.history).toHaveLength(5)
  expect((await api('GET', path + '/history')).data).toEqual(current.history)
  expect((await api('POST', path + '/actions/cancel', { expectedVersion: 5 })).status).toBe(422)
  expect((await api('GET', path)).data).toEqual(current)
}))

it('rejects arbitrary statuses, unknown actions, bad versions and skipped states without writing', () => example(async db => {
  const api = operator(db)
  const path = 'orders/S-2003'
  const before = await api('GET', path)
  for (const body of [{}, { expectedVersion: 1, status: 'completed' }, { expectedVersion: 0 },
    { expectedVersion: 1.5 }, { expectedVersion: '1' }, { expectedVersion: 1, action: 'cancel' }]) {
    expect((await api('POST', path + '/actions/accept', body)).status).toBe(400)
  }
  expect(await api('PATCH', path, { status: 'completed' })).toMatchObject({
    status: 404, data: { code: 'ROUTE_NOT_FOUND' },
  })
  expect((await api('POST', path + '/actions/force', { expectedVersion: 1 })).status).toBe(400)
  expect(await api('POST', path + '/actions/complete', { expectedVersion: 1 }))
    .toMatchObject({ status: 422, data: { code: 'INVALID_ACTION' } })
  expect(await api('GET', path)).toEqual(before)
}))

it('requires fresh review even when cancellation remains legal after acceptance', () => example(async db => {
  const api = operator(db)
  const path = 'orders/S-2003'
  const accepted = await api('POST', path + '/actions/accept', { expectedVersion: 1 })
  expect(accepted.data.allowedActions).toContain('cancel')
  expect(await api('POST', path + '/actions/cancel', { expectedVersion: 1 })).toMatchObject({
    status: 409, data: { code: 'VERSION_CONFLICT', details: { expectedVersion: 1, currentVersion: 2 } },
  })
  expect((await api('GET', path)).data).toEqual(accepted.data)
  const cancelled = await api('POST', path + '/actions/cancel', { expectedVersion: 2 })
  expect(cancelled.data).toMatchObject({ status: 'cancelled', version: 3, allowedActions: [] })
  expect(cancelled.data.history).toHaveLength(3)
}))

it('rolls back the status and version if the matching event cannot be inserted', () => example(async db => {
  const api = operator(db)
  const before = await api('GET', 'orders/S-2003')
  await db.execute(sql`alter table order_events add constraint simulate_action_failure check (false) not valid`)
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const result = await api('POST', 'orders/S-2003/actions/reject', { expectedVersion: 1 })
    expect(result.status).toBe(500)
    expect(await api('GET', 'orders/S-2003')).toEqual(before)
  } finally {
    log.mockRestore()
  }
}))

it('creates and edits menu items and customers, and uses them for quotes and order history', () => example(async db => {
  const api = operator(db, 'demo-marios')
  const menu = await api('POST', 'menu', { name: 'Calzone', priceCents: 1100, description: 'Spinach' })
  expect(menu).toMatchObject({ status: 201, data: { available: true, name: 'Calzone', priceCents: 1100 } })
  const itemId = menu.data.id
  const person = await api('POST', 'customers', { name: '  Pat  ' })
  expect(person).toMatchObject({ status: 201, data: { name: 'Pat' } })
  const id = person.data.id
  expect((await api('PATCH', 'customers/' + id, { name: 'Pat J.' })).status).toBe(200)
  expect((await api('GET', 'customers/' + id)).data).toEqual({ id, name: 'Pat J.' })
  expect((await api('GET', 'customers')).data).toContainEqual({ id, name: 'Pat J.' })
  expect((await api('GET', 'menu')).data).toContainEqual(menu.data)
  const cart = { customerId: id, fulfillment: 'pickup', items: [{ menuItemId: itemId, quantity: 1 }] }
  const old = await api('POST', 'quotes', cart)
  const price = await api('PATCH', 'menu/' + itemId, { priceCents: 1250 })
  expect(price.data).toEqual({ ...menu.data, priceCents: 1250 })
  expect(await api('POST', 'orders', { quoteId: old.data.id }, 'key')).toMatchObject({
    status: 409, data: { code: 'QUOTE_CHANGED', details: { quotedTotalCents: 1100, currentTotalCents: 1250 } },
  })
  const quote = await api('POST', 'quotes', cart)
  const order = await api('POST', 'orders', { quoteId: quote.data.id }, 'key')
  expect(order.status).toBe(201)
  await api('PATCH', 'menu/' + itemId, { name: 'Sold out', available: false })
  expect((await api('POST', 'quotes', cart)).data.code).toBe('ITEM_UNAVAILABLE')
  expect((await api('GET', 'orders?customerId=' + id)).data).toMatchObject([{ id: order.data.id }])
  expect((await api('GET', 'orders/' + order.data.id)).data.items).toMatchObject([{ itemName: 'Calzone', unitPriceCents: 1250 }])
}))

it('scopes edits even for identical IDs, and rejects invalid catalog input', () => example(async db => {
  const api = operator(db, 'demo-marios')
  expect((await api('PATCH', 'menu/roll', { priceCents: 2 })).status).toBe(404)
  expect((await api('PATCH', 'customers/sam', { name: 'Changed' })).status).toBe(404)
  await db.insert(customers).values({ restaurantId: 'sakura', id: 'alex', name: 'Another Alex' })
  await db.insert(menuItems).values({ restaurantId: 'sakura', id: 'pizza', name: 'Rice pizza', priceCents: 750 })
  await api('PATCH', 'menu/pizza', { priceCents: 2000 })
  await api('PATCH', 'customers/alex', { name: 'Alex B.' })
  const sushi = operator(db)
  expect((await sushi('GET', 'customers/alex')).data.name).toBe('Another Alex')
  expect((await sushi('GET', 'menu')).data).toContainEqual(expect.objectContaining({ id: 'pizza', priceCents: 750 }))
  for (const body of [{ priceCents: -1 }, { priceCents: 1.5 }, { id: 'fake' }, { restaurantId: 'sakura' }, {}, { name: ' ' }]) {
    expect((await api('PATCH', 'menu/pizza', body)).status).toBe(400)
  }
  expect((await api('POST', 'customers', { name: 'A', restaurantId: 'sakura' })).status).toBe(400)
  expect((await api('POST', 'menu', { id: 'fake', name: 'A', priceCents: 10 })).status).toBe(400)
}))
