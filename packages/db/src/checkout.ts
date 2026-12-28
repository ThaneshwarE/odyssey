import { and, eq, inArray } from 'drizzle-orm'
import { OrderingError, priceCart, type Clock } from '@odyssey/domain'
import type { Database } from './index'
import { loadSettings } from './configuration'
import { apiTokens, customers, menuItems, orders, orderItems, orderEvents, quotes, quoteItems } from './schema'
import { quoteRequest, submission, retryKey } from './validation'

async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('')
}

export async function restaurantForToken(db: Database, token: string) {
  const [mapping] = await db.select({ restaurantId: apiTokens.restaurantId })
    .from(apiTokens).where(eq(apiTokens.tokenHash, await digest(token)))
  return mapping?.restaurantId
}

type Cart = ReturnType<typeof quoteRequest.parse>

// Both quote and checkout take this path. A quote records what the user reviewed,
// but its old prices and availability are never inputs to the next calculation.
async function evaluate(tx: Database, restaurantId: string, cart: Cart, clock: Clock) {
  const config = await loadSettings(tx, restaurantId)
  const [customer] = await tx.select({ id: customers.id }).from(customers).where(and(
    eq(customers.restaurantId, restaurantId), eq(customers.id, cart.customerId),
  )).for('share')
  if (!customer) throw new OrderingError('CUSTOMER_NOT_FOUND', 'Customer not found.')

  const menu = await tx.select().from(menuItems).where(and(
    eq(menuItems.restaurantId, restaurantId), inArray(menuItems.id, cart.items.map(item => item.menuItemId)),
  )).orderBy(menuItems.id).for('share')

  const { items, ...prices } = priceCart(config, config.weeklyHours, menu, cart.fulfillment, cart.items, clock())
  return {
    autoAccept: config.autoAccept,
    receipt: { restaurantId, customerId: customer.id, fulfillment: cart.fulfillment, ...prices },
    items: items.map(item => ({ ...item, restaurantId })),
  }
}

export async function createQuote(db: Database, restaurantId: string, input: unknown, clock: Clock) {
  const cart = quoteRequest.parse(input)
  return db.transaction(async tx => {
    const { receipt, items } = await evaluate(tx, restaurantId, cart, clock)
    const id = crypto.randomUUID()
    await tx.insert(quotes).values({ id, ...receipt })
    await tx.insert(quoteItems).values(items.map(item => ({ ...item, quoteId: id })))
    return { id, ...receipt, items }
  })
}

type Order = typeof orders.$inferSelect

async function replay(tx: Database, order: Order, fingerprint: string) {
  if (order.requestFingerprint !== fingerprint) {
    throw new OrderingError('RETRY_CONFLICT', 'This key already belongs to a different request.')
  }
  const items = await tx.select().from(orderItems).where(and(
    eq(orderItems.restaurantId, order.restaurantId), eq(orderItems.orderId, order.id),
  )).orderBy(orderItems.menuItemId)
  return { order, items, replayed: true }
}

export async function submitOrder(db: Database, restaurantId: string, input: unknown, key: string, clock: Clock) {
  const { quoteId, notes = '' } = submission.parse(input)
  const idempotencyKey = retryKey.parse(key)
  const requestFingerprint = await digest(JSON.stringify({ quoteId, notes }))

  return db.transaction(async tx => {
    const existing = async () => {
      const [row] = await tx.select().from(orders).where(and(
        eq(orders.restaurantId, restaurantId), eq(orders.idempotencyKey, idempotencyKey),
      ))
      return row
    }

    // A completed retry must still work after the restaurant closes or the price changes.
    const previous = await existing()
    if (previous) return replay(tx, previous, requestFingerprint)

    const [quote] = await tx.select().from(quotes).where(and(
      eq(quotes.restaurantId, restaurantId), eq(quotes.id, quoteId),
    )).for('update')
    if (!quote) throw new OrderingError('QUOTE_NOT_FOUND', 'Quote not found.')

    // Another request may have bought this quote while we waited for its row lock.
    const [sold] = await tx.select().from(orders).where(and(
      eq(orders.restaurantId, restaurantId), eq(orders.quoteId, quoteId),
    ))
    if (sold) {
      if (sold.idempotencyKey === idempotencyKey) return replay(tx, sold, requestFingerprint)
      throw new OrderingError('QUOTE_USED', 'This quote has already been submitted.')
    }

    const lines = await tx.select({ menuItemId: quoteItems.menuItemId, quantity: quoteItems.quantity })
      .from(quoteItems).where(and(eq(quoteItems.restaurantId, restaurantId), eq(quoteItems.quoteId, quoteId)))
      .orderBy(quoteItems.menuItemId)
    const { receipt, items, autoAccept } = await evaluate(tx, restaurantId, {
      customerId: quote.customerId, fulfillment: quote.fulfillment, items: lines,
    }, clock)

    if (receipt.totalCents !== quote.totalCents) {
      throw new OrderingError('QUOTE_CHANGED', 'Request a fresh quote and review the new total.', {
        quotedTotalCents: quote.totalCents, currentTotalCents: receipt.totalCents,
      })
    }

    const id = crypto.randomUUID()
    const status = autoAccept ? 'accepted' : 'pending'
    const [order] = await tx.insert(orders).values({
      ...receipt, id, quoteId, notes, status, idempotencyKey, requestFingerprint,
    }).onConflictDoNothing({ target: [orders.restaurantId, orders.idempotencyKey] }).returning()

    // The same key can race on two different quotes. The unique index picks one winner.
    if (!order) {
      const winner = await existing()
      if (winner) return replay(tx, winner, requestFingerprint)
      throw new OrderingError('RETRY_CONFLICT', 'Retry the original submission.')
    }

    await tx.insert(orderItems).values(items.map(item => ({ ...item, orderId: id })))
    await tx.insert(orderEvents).values({ restaurantId, orderId: id, version: 1,
      fromStatus: null, toStatus: status, createdAt: receipt.createdAt })
    return { order, items, replayed: false }
  })
}
