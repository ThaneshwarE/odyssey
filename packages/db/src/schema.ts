import { sql } from 'drizzle-orm'
import {
  boolean, check, foreignKey, index, integer, jsonb, pgEnum, pgTable,
  primaryKey, text, timestamp, unique,
} from 'drizzle-orm/pg-core'

export const fulfillment = pgEnum('fulfillment', ['pickup', 'delivery'])
export const orderStatus = pgEnum('order_status', [
  'pending', 'accepted', 'preparing', 'ready', 'completed', 'cancelled', 'rejected',
])
export const proposalKind = pgEnum('proposal_kind', ['settings_patch', 'order_action'])
export const proposalStatus = pgEnum('proposal_status', ['pending', 'confirmed', 'cancelled'])

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const version = () => integer('version').notNull().default(1)

export const restaurants = pgTable('restaurants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
}, t => [check('restaurant_name_present', sql`length(trim(${t.name})) > 0`)])

const restaurantId = () => text('restaurant_id').notNull().references(() => restaurants.id)

export const apiTokens = pgTable('api_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  restaurantId: restaurantId(),
}, t => [check('token_digest', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`)])

// Restaurant ID is also the primary key, so there can only be one settings row.
export const settings = pgTable('restaurant_settings', {
  restaurantId: restaurantId().primaryKey(),
  acceptingOrders: boolean('accepting_orders').notNull(),
  pickupEnabled: boolean('pickup_enabled').notNull(),
  deliveryEnabled: boolean('delivery_enabled').notNull(),
  timezone: text('timezone').notNull(),
  preparationMinutes: integer('preparation_minutes').notNull(),
  pickupMinimumCents: integer('pickup_minimum_cents').notNull(),
  deliveryMinimumCents: integer('delivery_minimum_cents').notNull(),
  deliveryFeeCents: integer('delivery_fee_cents').notNull(),
  autoAccept: boolean('auto_accept').notNull(),
  version: version(),
}, t => [
  check('settings_version_positive', sql`${t.version} > 0`),
  check('timezone_present', sql`length(trim(${t.timezone})) > 0`),
  check('preparation_nonnegative', sql`${t.preparationMinutes} >= 0`),
  check('settings_money_nonnegative', sql`${t.pickupMinimumCents} >= 0 and ${t.deliveryMinimumCents} >= 0 and ${t.deliveryFeeCents} >= 0`),
])

// ISO weekdays start at Monday = 1. A missing row means no window starts that day.
// Minutes since local midnight. A smaller closing value means the following day.
export const openingHours = pgTable('opening_hours', {
  restaurantId: text('restaurant_id').notNull(),
  weekday: integer('weekday').notNull(),
  opens: integer('opens').notNull(),
  closes: integer('closes').notNull(),
}, t => [
  primaryKey({ columns: [t.restaurantId, t.weekday] }),
  foreignKey({ name: 'opening_settings_fk', columns: [t.restaurantId], foreignColumns: [settings.restaurantId] }),
  check('valid_weekday', sql`${t.weekday} between 1 and 7`),
  check('valid_window', sql`${t.opens} between 0 and 1439 and ${t.closes} between 0 and 1439 and ${t.opens} <> ${t.closes}`),
])

export const menuItems = pgTable('menu_items', {
  restaurantId: restaurantId(),
  id: text('id').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  priceCents: integer('price_cents').notNull(),
  available: boolean('available').notNull().default(true),
}, t => [
  primaryKey({ columns: [t.restaurantId, t.id] }),
  check('menu_price_nonnegative', sql`${t.priceCents} >= 0`),
  check('menu_name_present', sql`length(trim(${t.name})) > 0`),
])

export const customers = pgTable('customers', {
  restaurantId: restaurantId(),
  id: text('id').notNull(),
  name: text('name').notNull(),
}, t => [
  primaryKey({ columns: [t.restaurantId, t.id] }),
  check('customer_name_present', sql`length(trim(${t.name})) > 0`),
])

// Quotes record an offer. Orders keep their own immutable purchase-time receipt.
const receipt = () => ({
  restaurantId: restaurantId(),
  id: text('id').notNull(),
  customerId: text('customer_id').notNull(),
  fulfillment: fulfillment('fulfillment').notNull(),
  subtotalCents: integer('subtotal_cents').notNull(),
  deliveryFeeCents: integer('delivery_fee_cents').notNull(),
  totalCents: integer('total_cents').notNull(),
  fulfillAt: timestamp('fulfill_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
})

export const quotes = pgTable('quotes', receipt(), t => [
  primaryKey({ columns: [t.restaurantId, t.id] }),
  foreignKey({ columns: [t.restaurantId, t.customerId], foreignColumns: [customers.restaurantId, customers.id] }),
  check('quote_total', sql`${t.subtotalCents} >= 0 and ${t.deliveryFeeCents} >= 0 and ${t.totalCents} = ${t.subtotalCents} + ${t.deliveryFeeCents}`),
  check('quote_pickup_no_fee', sql`${t.fulfillment} = 'delivery' or ${t.deliveryFeeCents} = 0`),
  check('quote_time', sql`${t.fulfillAt} >= ${t.createdAt}`),
])

export const orders = pgTable('orders', {
  ...receipt(),
  quoteId: text('quote_id').notNull(),
  status: orderStatus('status').notNull(),
  notes: text('notes').notNull().default(''),
  version: version(),
  idempotencyKey: text('idempotency_key').notNull(),
  requestFingerprint: text('request_fingerprint').notNull(),
}, t => [
  primaryKey({ columns: [t.restaurantId, t.id] }),
  foreignKey({ columns: [t.restaurantId, t.customerId], foreignColumns: [customers.restaurantId, customers.id] }),
  foreignKey({ columns: [t.restaurantId, t.quoteId], foreignColumns: [quotes.restaurantId, quotes.id] }),
  unique('order_per_quote').on(t.restaurantId, t.quoteId),
  unique('order_per_retry_key').on(t.restaurantId, t.idempotencyKey),
  check('order_retry_fields', sql`length(trim(${t.idempotencyKey})) > 0 and length(${t.requestFingerprint}) > 0`),
  check('order_version_positive', sql`${t.version} > 0`),
  check('order_total', sql`${t.subtotalCents} >= 0 and ${t.deliveryFeeCents} >= 0 and ${t.totalCents} = ${t.subtotalCents} + ${t.deliveryFeeCents}`),
  check('order_pickup_no_fee', sql`${t.fulfillment} = 'delivery' or ${t.deliveryFeeCents} = 0`),
  check('order_time', sql`${t.fulfillAt} >= ${t.createdAt}`),
  index('order_history').on(t.restaurantId, t.createdAt.desc(), t.id),
  index('customer_orders').on(t.restaurantId, t.customerId, t.createdAt.desc()),
])

const line = () => ({
  restaurantId: restaurantId(),
  menuItemId: text('menu_item_id').notNull(),
  itemName: text('item_name').notNull(),
  unitPriceCents: integer('unit_price_cents').notNull(),
  quantity: integer('quantity').notNull(),
})

export const quoteItems = pgTable('quote_items', {
  ...line(), quoteId: text('quote_id').notNull(),
}, t => [
  primaryKey({ columns: [t.restaurantId, t.quoteId, t.menuItemId] }),
  foreignKey({ columns: [t.restaurantId, t.quoteId], foreignColumns: [quotes.restaurantId, quotes.id] }),
  foreignKey({ name: 'quote_line_menu_fk', columns: [t.restaurantId, t.menuItemId], foreignColumns: [menuItems.restaurantId, menuItems.id] }),
  check('valid_quote_line', sql`${t.quantity} > 0 and ${t.unitPriceCents} >= 0`),
])

export const orderItems = pgTable('order_items', {
  ...line(), orderId: text('order_id').notNull(),
}, t => [
  primaryKey({ columns: [t.restaurantId, t.orderId, t.menuItemId] }),
  foreignKey({ columns: [t.restaurantId, t.orderId], foreignColumns: [orders.restaurantId, orders.id] }),
  foreignKey({ name: 'order_line_menu_fk', columns: [t.restaurantId, t.menuItemId], foreignColumns: [menuItems.restaurantId, menuItems.id] }),
  check('valid_order_line', sql`${t.quantity} > 0 and ${t.unitPriceCents} >= 0`),
])

// The first event records creation. Each subsequent version can have one event.
export const orderEvents = pgTable('order_events', {
  restaurantId: restaurantId(),
  orderId: text('order_id').notNull(),
  version: integer('version').notNull(),
  fromStatus: orderStatus('from_status'),
  toStatus: orderStatus('to_status').notNull(),
  createdAt: createdAt(),
}, t => [
  primaryKey({ columns: [t.restaurantId, t.orderId, t.version] }),
  foreignKey({ columns: [t.restaurantId, t.orderId], foreignColumns: [orders.restaurantId, orders.id] }),
  check('valid_event', sql`(${t.version} = 1 and ${t.fromStatus} is null and ${t.toStatus} in ('pending', 'accepted'))
    or (${t.version} > 1 and ${t.fromStatus} is not null and ${t.fromStatus} <> ${t.toStatus})`),
])

export const proposals = pgTable('agent_proposals', {
  restaurantId: restaurantId(),
  id: text('id').notNull(),
  kind: proposalKind('kind').notNull(),
  orderId: text('order_id'),
  changes: jsonb('changes').$type<Record<string, unknown>>().notNull(),
  expectedVersion: integer('expected_version').notNull(),
  status: proposalStatus('status').notNull().default('pending'),
  createdAt: createdAt(),
}, t => [
  primaryKey({ columns: [t.restaurantId, t.id] }),
  foreignKey({ name: 'proposal_order_fk', columns: [t.restaurantId, t.orderId], foreignColumns: [orders.restaurantId, orders.id] }),
  check('proposal_version_positive', sql`${t.expectedVersion} > 0`),
  check('proposal_target', sql`(${t.kind} = 'order_action') = (${t.orderId} is not null)`),
  check('proposal_object', sql`jsonb_typeof(${t.changes}) = 'object' and ${t.changes} <> '{}'::jsonb`),
])
