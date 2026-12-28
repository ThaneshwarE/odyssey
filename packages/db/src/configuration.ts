import { eq } from 'drizzle-orm'
import { checkVersion, OrderingError } from '@odyssey/domain'
import type { Database } from './index'
import { openingHours, settings } from './schema'
import { settingsChange } from './validation'

// Every schedule writer must first lock the parent settings row. Readers hold a shared
// lock through checkout so they always see one coherent settings + hours version.
export async function loadSettings(tx: Database, restaurantId: string) {
  const [config] = await tx.select().from(settings).where(eq(settings.restaurantId, restaurantId)).for('share')
  if (!config) throw new OrderingError('SETTINGS_NOT_FOUND', 'Restaurant settings are missing.')
  const weeklyHours = await tx.select({
    weekday: openingHours.weekday, opens: openingHours.opens, closes: openingHours.closes,
  }).from(openingHours).where(eq(openingHours.restaurantId, restaurantId)).orderBy(openingHours.weekday)
  const { restaurantId: _owner, ...fields } = config
  return { ...fields, weeklyHours }
}

export function readSettings(db: Database, restaurantId: string) {
  return db.transaction(tx => loadSettings(tx, restaurantId))
}

export async function changeSettings(db: Database, restaurantId: string, input: unknown) {
  const { expectedVersion, changes } = settingsChange.parse(input)
  return db.transaction(async tx => {
    const owner = eq(settings.restaurantId, restaurantId)
    const [current] = await tx.select().from(settings).where(owner).for('update')
    if (!current) throw new OrderingError('SETTINGS_NOT_FOUND', 'Restaurant settings are missing.')
    checkVersion('Settings', expectedVersion, current.version)
    const { weeklyHours, ...fields } = changes
    await tx.update(settings).set({ ...fields, version: current.version + 1 }).where(owner)
    // Omit weeklyHours to leave it unchanged. An explicit [] closes the entire week.
    if (weeklyHours !== undefined) {
      await tx.delete(openingHours).where(eq(openingHours.restaurantId, restaurantId))
      if (weeklyHours.length) {
        await tx.insert(openingHours).values(weeklyHours.map(row => ({ restaurantId, ...row })))
      }
    }
    return loadSettings(tx, restaurantId)
  })
}
