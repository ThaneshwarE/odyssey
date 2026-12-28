import { expect, it } from 'vitest'
import { availability, isOpenAt, priceCart } from '@odyssey/domain'
import { demoRestaurants } from '../packages/db/scripts/seed'

const { config, hours } = demoRestaurants[0]!
const now = new Date('2026-07-10T16:00:00Z')
const menu = [{ id: 'pizza', name: 'Pizza', priceCents: 1500, available: true }]
const cart = [{ menuItemId: 'pizza', quantity: 1 }]

it.each([
  ['2026-07-10T07:39:59Z', false], // ready 09:59:59 in Rome
  ['2026-07-10T07:40:00Z', true],  // ready exactly at 10:00
  ['2026-07-10T19:39:59Z', true],  // ready 21:59:59
  ['2026-07-10T19:40:00Z', false], // ready exactly at closing
])('checks local fulfillment time for a request at %s', (time, eligible) => {
  const result = availability(config, hours, 'delivery', new Date(time))
  expect(result.blockers.length === 0).toBe(eligible)
})

it('checks yesterday across midnight and the Sunday to Monday boundary', () => {
  const sunday = [{ weekday: 7, opens: 1080, closes: 120 }]
  const open = (time: string) => isOpenAt(new Date(time), 'UTC', sunday)
  expect(open('2026-07-12T18:00Z')).toBe(true)
  expect(open('2026-07-13T00:00Z')).toBe(true)
  expect(open('2026-07-13T01:59Z')).toBe(true)
  expect(open('2026-07-13T02:00Z')).toBe(false)
  expect(open('2026-07-13T18:00Z')).toBe(false)
})

it('adds elapsed prep time across the daylight-saving gap before comparing local hours', () => {
  const result = availability(config, [{ weekday: 7, opens: 180, closes: 240 }], 'pickup',
    new Date('2026-03-29T00:50:00Z'))
  expect(result.fulfillAt.toISOString()).toBe('2026-03-29T01:10:00.000Z') // 03:10 in Rome
  expect(result.blockers).toEqual([])
})

it('identifies multiple restaurant blockers for later diagnosis', () => {
  const result = availability({ ...config, acceptingOrders: false, deliveryEnabled: false }, [], 'delivery', now)
  expect(result.blockers.map(b => b.code)).toEqual(['ORDERS_DISABLED', 'DELIVERY_DISABLED', 'CLOSED'])
})

it('accepts the exact food minimum and charges delivery only once', () => {
  expect(priceCart(config, hours, menu, 'delivery', cart, now)).toMatchObject({
    subtotalCents: 1500, deliveryFeeCents: 300, totalCents: 1800,
  })
  expect(priceCart(config, hours, menu, 'pickup', cart, now).totalCents).toBe(1500)
})

it.each([0, -1, 0.5, NaN, Infinity, 2_147_483_648])('rejects quantity %s inside the shared rules', quantity => {
  expect(() => priceCart(config, hours, menu, 'pickup', [{ menuItemId: 'pizza', quantity }], now))
    .toThrow(/positive whole number/)
})

it('rejects amounts that cannot fit into a database integer', () => {
  expect(() => priceCart(config, hours, menu, 'delivery', [{ menuItemId: 'pizza', quantity: 2_000_000 }], now))
    .toThrow(/supported amount/)
})
