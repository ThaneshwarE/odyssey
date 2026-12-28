import { and, desc, eq } from 'drizzle-orm'
import { allowedActions, checkVersion, nextStatus, OrderingError, type Clock } from '@odyssey/domain'
import type { Database } from './index'
import { orderEvents, orderItems, orders } from './schema'
import { actionRequest, orderFilters } from './validation'

function summarize(row: typeof orders.$inferSelect) {
  // Keep retry metadata, token-derived restaurant IDs and other internal fields private.
  const { id, quoteId, customerId, fulfillment, subtotalCents, deliveryFeeCents, totalCents,
    status, version, createdAt, fulfillAt } = row
  return { id, quoteId, customerId, fulfillment, subtotalCents, deliveryFeeCents, totalCents,
    status, version, createdAt, fulfillAt, allowedActions: allowedActions(status) }
}

export async function listOrders(db: Database, restaurantId: string, input: unknown = {}) {
  const { customerId, status } = orderFilters.parse(input)
  const rows = await db.select().from(orders).where(and(
    eq(orders.restaurantId, restaurantId),
    customerId ? eq(orders.customerId, customerId) : undefined,
    status ? eq(orders.status, status) : undefined,
  )).orderBy(desc(orders.createdAt), orders.id)
  return rows.map(summarize)
}

function scopedOrder(restaurantId: string, id: string) {
  return and(eq(orders.restaurantId, restaurantId), eq(orders.id, id))
}

async function details(tx: Database, row: typeof orders.$inferSelect) {
  const { restaurantId, id } = row
  const items = await tx.select({
    menuItemId: orderItems.menuItemId, itemName: orderItems.itemName,
    quantity: orderItems.quantity, unitPriceCents: orderItems.unitPriceCents,
  }).from(orderItems).where(and(
    eq(orderItems.restaurantId, restaurantId), eq(orderItems.orderId, id),
  )).orderBy(orderItems.menuItemId)
  const history = await tx.select({
    version: orderEvents.version, fromStatus: orderEvents.fromStatus,
    toStatus: orderEvents.toStatus, createdAt: orderEvents.createdAt,
  }).from(orderEvents).where(and(
    eq(orderEvents.restaurantId, restaurantId), eq(orderEvents.orderId, id),
  )).orderBy(orderEvents.version)
  return { ...summarize(row), notes: row.notes, items, history }
}

export function getOrder(db: Database, restaurantId: string, id: string) {
  return db.transaction(async tx => {
    // Hold the version steady until the receipt and event list have both been read.
    const [row] = await tx.select().from(orders).where(scopedOrder(restaurantId, id)).for('share')
    if (!row) throw new OrderingError('ORDER_NOT_FOUND', 'Order not found.')
    return details(tx, row)
  })
}

export async function applyOrderAction(
  db: Database, restaurantId: string, id: string, input: unknown, clock: Clock,
) {
  const { action, expectedVersion } = actionRequest.parse(input)
  return db.transaction(async tx => {
    const target = scopedOrder(restaurantId, id)
    const [current] = await tx.select().from(orders).where(target).for('update')
    if (!current) throw new OrderingError('ORDER_NOT_FOUND', 'Order not found.')

    // Check the observed version first. Even a still-valid action needs fresh review.
    checkVersion('Order', expectedVersion, current.version)
    const status = nextStatus(current.status, action)
    const version = current.version + 1
    const [updated] = await tx.update(orders).set({ status, version }).where(target).returning()
    if (!updated) throw new Error('Locked order disappeared')

    // This insert and the update either commit together or both roll back.
    await tx.insert(orderEvents).values({
      restaurantId, orderId: id, version, fromStatus: current.status, toStatus: status, createdAt: clock(),
    })
    return details(tx, updated)
  })
}
