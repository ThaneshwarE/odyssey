import { and, eq } from 'drizzle-orm'
import { nextStatus, OrderingError, type Clock } from '@odyssey/domain'
import type { Database } from './index'
import { proposals } from './schema'
import { changeSettings, readSettings } from './configuration'
import { applyOrderAction, getOrder } from './orders'
import { actionRequest, settingsChange } from './validation'

type Draft = Pick<typeof proposals.$inferInsert, 'kind' | 'changes' | 'expectedVersion' | 'orderId'>

async function save(db: Database, restaurantId: string, draft: Draft) {
  const id = crypto.randomUUID()
  await db.insert(proposals).values({ restaurantId, id, ...draft })
  return { id, ...draft }
}

export async function proposeSettings(db: Database, restaurantId: string, patch: unknown) {
  const current = await readSettings(db, restaurantId)
  const { changes, expectedVersion } = settingsChange.parse({ changes: patch, expectedVersion: current.version })
  const fields = Object.keys(changes) as (keyof typeof changes)[]
  if (fields.every(key => current[key] === changes[key])) {
    throw new OrderingError('NO_CHANGE', 'Those settings already have the requested values.')
  }
  const before = Object.fromEntries(fields.map(key => [key, current[key]]))
  const draft = await save(db, restaurantId, { kind: 'settings_patch', changes, expectedVersion, orderId: null })
  return { ...draft, before, after: changes }
}

export async function proposeAction(db: Database, restaurantId: string, orderId: string, input: unknown) {
  const order = await getOrder(db, restaurantId, orderId)
  const { action, expectedVersion } = actionRequest.parse({ action: input, expectedVersion: order.version })
  const status = nextStatus(order.status, action)
  const draft = await save(db, restaurantId, { kind: 'order_action', orderId, changes: { action }, expectedVersion })
  return { ...draft, before: { status: order.status }, after: { status } }
}

// Only the operator endpoint calls this. Lock the proposal before checking its status.
// Both the underlying write and closing the proposal commit in the same transaction.
export function decideProposal(
  db: Database, restaurantId: string, id: string, decision: 'confirm' | 'cancel', clock: Clock,
) {
  return db.transaction(async tx => {
    const target = and(eq(proposals.restaurantId, restaurantId), eq(proposals.id, id))
    const [draft] = await tx.select().from(proposals).where(target).for('update')
    if (!draft) throw new OrderingError('PROPOSAL_NOT_FOUND', 'Proposal not found.')
    if (draft.status !== 'pending') {
      throw new OrderingError('PROPOSAL_CLOSED', 'This proposal was already ' + draft.status + '.')
    }

    if (decision === 'cancel') {
      await tx.update(proposals).set({ status: 'cancelled' }).where(target)
      return { id, status: 'cancelled' as const }
    }

    // Use only the stored payload. The existing services re-check versions and business rules.
    const { expectedVersion, changes } = draft
    const result = draft.kind === 'settings_patch'
      ? await changeSettings(tx, restaurantId, { expectedVersion, changes })
      : await applyOrderAction(tx, restaurantId, draft.orderId!, { ...changes, expectedVersion }, clock)
    await tx.update(proposals).set({ status: 'confirmed' }).where(target)
    return { id, status: 'confirmed' as const, version: result.version,
      orderStatus: 'status' in result ? result.status : undefined, changes }
  })
}
