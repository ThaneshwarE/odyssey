import type { z } from 'zod'
import { listMenu, loadSettings, type Database, type quoteRequest } from '@odyssey/db'
import { availability, OrderingError, priceCart, type Clock } from '@odyssey/domain'

type Quote = z.infer<typeof quoteRequest>
export const money = (cents: number) => '€' + (cents / 100).toFixed(2)

export function diagnose(
  db: Database, restaurantId: string, clock: Clock, method: Quote['fulfillment'], cart?: Quote['items'],
) {
  return db.transaction(async tx => {
    const settings = await loadSettings(tx, restaurantId)
    const menu = await listMenu(tx, restaurantId)
    const now = clock()
    const { weeklyHours, timezone, preparationMinutes } = settings
    const { fulfillAt, blockers } = availability(settings, weeklyHours, method, now)
    const availableItems = menu.filter(item => item.available).length
    const minimumCents = method === 'pickup' ? settings.pickupMinimumCents : settings.deliveryMinimumCents
    let subtotalCents: number | undefined
    if (!availableItems) blockers.push({ code: 'ITEM_UNAVAILABLE', message: 'No menu items are available.' })
    if (cart && !blockers.length) {
      try {
        subtotalCents = priceCart(settings, weeklyHours, menu, method, cart, now).subtotalCents
      } catch (error) {
        if (!(error instanceof OrderingError)) throw error
        subtotalCents = error.details?.subtotalCents
        blockers.push({ code: error.code, message: error.message })
      }
    }
    const summary = blockers.length ? blockers.map(b => b.message).join(' ')
      : cart ? 'This cart passes the current ordering checks.' : 'No restaurant-wide blocker found for ' + method + '.'
    const subtotal = subtotalCents === undefined ? '' : ' Cart subtotal is ' + money(subtotalCents) + '.'
    return {
      message: summary + subtotal + ' The ' + method + ' minimum is ' + money(minimumCents) +
        ' before fees. ' + availableItems + ' of ' + menu.length + ' menu items are available.' +
        (!cart && !blockers.length ? ' Supply the cart to check specific items and quantities.' : ''),
      result: { method, blockers, timezone, preparationMinutes, fulfillAt: fulfillAt.toISOString(),
        minimumCents, subtotalCents, availableItems, totalItems: menu.length, cartProvided: !!cart },
    }
  })
}
