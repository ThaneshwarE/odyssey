import type { menuItems, quotes, settings } from '../../db/src/schema'
import { isOpenAt, type Window } from './hours'

type Rules = Omit<typeof settings.$inferSelect, 'restaurantId' | 'version'>
type MenuEntry = Pick<typeof menuItems.$inferSelect, 'id' | 'name' | 'priceCents' | 'available'>
type Method = typeof quotes.$inferSelect.fulfillment
type CartItem = { menuItemId: string; quantity: number }
type Blocker = { code: string; message: string }

export class OrderingError extends Error {
  constructor(readonly code: string, message: string, readonly details?: Record<string, number>) {
    super(message)
  }
}

// Diagnosis and checkout can both inspect these blockers, even without a complete cart.
export function availability(rules: Rules, hours: readonly Window[], method: Method, now: Date) {
  const fulfillAt = new Date(now.getTime() + rules.preparationMinutes * 60_000)
  const blockers: Blocker[] = []
  if (!rules.acceptingOrders) blockers.push({ code: 'ORDERS_DISABLED', message: 'The restaurant has paused new orders.' })
  if (method === 'delivery' && !rules.deliveryEnabled) {
    blockers.push({ code: 'DELIVERY_DISABLED', message: 'Delivery is disabled.' })
  }
  if (method === 'pickup' && !rules.pickupEnabled) {
    blockers.push({ code: 'PICKUP_DISABLED', message: 'Pickup is disabled.' })
  }
  if (!isOpenAt(fulfillAt, rules.timezone, hours)) {
    blockers.push({ code: 'CLOSED', message: 'The restaurant is closed at the estimated fulfillment time.' })
  }
  return { fulfillAt, blockers }
}

const maxInteger = 2_147_483_647 // PostgreSQL integer column limit

// Pure calculation. Only server-side menu rows and settings supply prices.
export function priceCart(
  rules: Rules, hours: readonly Window[], menu: readonly MenuEntry[],
  method: Method, cart: readonly CartItem[], now: Date,
) {
  if (!cart.length) throw new OrderingError('EMPTY_CART', 'Choose at least one item.')
  const { fulfillAt, blockers } = availability(rules, hours, method, now)
  const first = blockers[0]
  if (first) throw new OrderingError(first.code, first.message)

  const byId = new Map(menu.map(item => [item.id, item]))
  const seen = new Set<string>()
  let subtotalCents = 0
  const items = cart.map(({ menuItemId, quantity }) => {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxInteger) {
      throw new OrderingError('INVALID_QUANTITY', 'Quantity must be a positive whole number within range.')
    }
    if (seen.has(menuItemId)) throw new OrderingError('DUPLICATE_ITEM', 'Use one line per item and adjust its quantity.')
    seen.add(menuItemId)

    const item = byId.get(menuItemId)
    if (!item?.available) throw new OrderingError('ITEM_UNAVAILABLE', 'An item is unavailable on this menu.')
    subtotalCents += item.priceCents * quantity
    return { menuItemId, quantity, itemName: item.name, unitPriceCents: item.priceCents }
  })

  const delivery = method === 'delivery'
  const minimumCents = delivery ? rules.deliveryMinimumCents : rules.pickupMinimumCents
  if (subtotalCents < minimumCents) {
    throw new OrderingError('MINIMUM_UNMET', 'Food subtotal is below the minimum for ' + method + '.',
      { subtotalCents, minimumCents })
  }
  const deliveryFeeCents = delivery ? rules.deliveryFeeCents : 0
  const totalCents = subtotalCents + deliveryFeeCents
  if (!Number.isSafeInteger(totalCents) || totalCents > maxInteger) {
    throw new OrderingError('TOTAL_TOO_LARGE', 'The total exceeds the supported amount.')
  }

  return { items, subtotalCents, deliveryFeeCents, totalCents, createdAt: now, fulfillAt }
}
