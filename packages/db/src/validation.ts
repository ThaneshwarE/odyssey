import { createInsertSchema, createSelectSchema } from 'drizzle-zod'
import { z } from 'zod'
import { orderActions } from '@odyssey/domain'
import { customers, menuItems, openingHours, orders, restaurants, settings } from './schema'

// Derive the types from Drizzle, then narrow accepted values at the application boundary.
const money = z.number().int().min(0).max(2_147_483_647)
const nonempty = z.string().trim().min(1)

export const settingsRow = createInsertSchema(settings, {
  timezone: nonempty.refine(zone => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone })
      return true
    } catch {
      return false
    }
  }, 'Unknown timezone'),
  preparationMinutes: z.number().int().min(0).max(2_147_483_647),
  pickupMinimumCents: money,
  deliveryMinimumCents: money,
  deliveryFeeCents: money,
}).strict()

const openingFields = createInsertSchema(openingHours, {
  weekday: z.number().int().min(1).max(7),
  opens: z.number().int().min(0).max(1439),
  closes: z.number().int().min(0).max(1439),
}).strict()

const distinctTimes = (row: { opens: number; closes: number }) => row.opens !== row.closes
export const openingRow = openingFields.refine(distinctTimes, 'Opening and closing times must differ')

const weeklyHours = z.array(openingFields.omit({ restaurantId: true })
  .refine(distinctTimes, 'Opening and closing times must differ')).max(7)
  .refine(rows => new Set(rows.map(row => row.weekday)).size === rows.length, 'Use one window per weekday')
const editable = settingsRow.omit({ restaurantId: true, version: true }).extend({ weeklyHours })
export const settingsView = editable.extend({ version: z.int().positive() })
export const settingsChange = z.strictObject({
  expectedVersion: z.int().positive(),
  changes: editable.partial().refine(value => Object.keys(value).length > 0, 'Specify at least one change'),
})

export const quoteRequest = z.strictObject({
  customerId: nonempty,
  fulfillment: createSelectSchema(orders).shape.fulfillment,
  items: z.array(z.strictObject({
    menuItemId: nonempty,
    quantity: z.int().positive().max(2_147_483_647),
  })).min(1).max(500),
})
export const submission = z.strictObject({ quoteId: nonempty, notes: z.string().optional() })
export const retryKey = nonempty.max(200)

export const menuRow = createInsertSchema(menuItems, { name: nonempty, priceCents: money }).strict()
export const customerRow = createInsertSchema(customers, { name: nonempty }).strict()
export const storedOrder = createSelectSchema(orders)

export const actionRequest = z.strictObject({
  action: z.enum(orderActions),
  expectedVersion: z.int().positive(),
})
export const orderFilters = z.strictObject({
  status: storedOrder.shape.status.optional(),
  customerId: nonempty.optional(),
})
export const restaurantView = createSelectSchema(restaurants)
export const menuView = createSelectSchema(menuItems).omit({ restaurantId: true })
export const menuInput = menuRow.omit({ id: true, restaurantId: true })
export const menuPatch = menuInput.partial().refine(value => Object.keys(value).length > 0, 'Specify a menu change')
export const customerView = createSelectSchema(customers).omit({ restaurantId: true })
export const customerInput = customerRow.omit({ id: true, restaurantId: true })
