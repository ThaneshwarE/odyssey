import type { GetSettings200, PatchSettingsBody } from './generated/api'

export const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const switches = {
  acceptingOrders: 'Accepting orders', autoAccept: 'Auto-accept new orders',
  pickupEnabled: 'Pickup enabled', deliveryEnabled: 'Delivery enabled',
}
export const prices = {
  pickupMinimumCents: 'Pickup minimum', deliveryMinimumCents: 'Delivery minimum', deliveryFeeCents: 'Delivery fee',
}
export function toTime(n: number) {
  return [Math.floor(n / 60), n % 60].map(v => String(v).padStart(2, '0')).join(':')
}

function minutes(value: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('Use valid opening and closing times.')
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(-2))
}

function cents(text: string) {
  const value = text.trim().replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error('Use a non-negative amount with up to two decimals.')
  return Math.round(Number(value) * 100)
}

// Convert browser inputs to the API's minutes and integer cents only at submission.
export function makePatch(original: GetSettings200, form: FormData): PatchSettingsBody {
  const text = (name: string) => String(form.get(name) ?? '').trim()
  const changes: PatchSettingsBody['changes'] = {}
  for (const key of Object.keys(switches) as (keyof typeof switches)[]) {
    if (form.has(key) !== original[key]) changes[key] = form.has(key)
  }
  for (const key of Object.keys(prices) as (keyof typeof prices)[]) {
    const value = cents(text(key))
    if (value !== original[key]) changes[key] = value
  }
  const timezone = text('timezone')
  if (timezone !== original.timezone) changes.timezone = timezone
  const prep = text('preparationMinutes')
  if (!/^\d+$/.test(prep)) throw new Error('Preparation time must be a whole number of minutes.')
  if (Number(prep) !== original.preparationMinutes) changes.preparationMinutes = Number(prep)
  const weeklyHours = days.flatMap((day, i) => {
    if (!form.has(day)) return []
    const opens = minutes(text(day + '-opens'))
    const closes = minutes(text(day + '-closes'))
    if (opens === closes) throw new Error(day + ' needs different opening and closing times.')
    return [{ weekday: i + 1, opens, closes }]
  })
  if (JSON.stringify(weeklyHours) !== JSON.stringify(original.weeklyHours)) changes.weeklyHours = weeklyHours
  return { changes, expectedVersion: original.version }
}
