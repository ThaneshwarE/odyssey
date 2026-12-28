import { and, eq } from 'drizzle-orm'
import type { Database } from '../src/index'
import { customers, menuItems, orderEvents, orderItems, orders, restaurants, settings } from '../src/schema'

// Local read-only teaching aid. This script is never exposed as an API route or agent tool.
export async function showDemo(db: Database) {
  console.table(await db.select({
    restaurant: restaurants.name, zone: settings.timezone, delivery: settings.deliveryEnabled,
    feeCents: settings.deliveryFeeCents, autoAccept: settings.autoAccept,
  }).from(restaurants).innerJoin(settings, eq(settings.restaurantId, restaurants.id)).orderBy(restaurants.id))

  console.table(await db.select({
    restaurant: orders.restaurantId, order: orders.id, customer: customers.name,
    status: orders.status, subtotal: orders.subtotalCents, fee: orders.deliveryFeeCents, total: orders.totalCents,
  }).from(orders).innerJoin(customers, and(
    eq(customers.restaurantId, orders.restaurantId), eq(customers.id, orders.customerId),
  )).orderBy(orders.restaurantId, orders.id))

  console.log('M-1001 • compare the receipt with the current menu (all amounts in cents)')
  console.table(await db.select({
    receiptItem: orderItems.itemName, quantity: orderItems.quantity,
    priceAtPurchase: orderItems.unitPriceCents, priceToday: menuItems.priceCents,
  }).from(orderItems).innerJoin(menuItems, and(
    eq(orderItems.restaurantId, menuItems.restaurantId), eq(orderItems.menuItemId, menuItems.id),
  )).where(and(eq(orderItems.restaurantId, 'marios'), eq(orderItems.orderId, 'M-1001'))))

  console.log('M-1001 • status changes in version order')
  console.table(await db.select({
    version: orderEvents.version, before: orderEvents.fromStatus,
    after: orderEvents.toStatus, time: orderEvents.createdAt,
  }).from(orderEvents).where(and(
    eq(orderEvents.restaurantId, 'marios'), eq(orderEvents.orderId, 'M-1001'),
  )).orderBy(orderEvents.version))
}
