import type { orders } from '../../db/src/schema'
import { OrderingError } from './ordering'

export type Status = typeof orders.$inferSelect.status
export const orderActions = ['accept', 'reject', 'start_preparing', 'mark_ready', 'complete', 'cancel'] as const
export type OrderAction = typeof orderActions[number]

// Each row lists the only actions allowed from that status. Empty rows are terminal.
const transitions: Record<Status, Partial<Record<OrderAction, Status>>> = {
  pending: { accept: 'accepted', reject: 'rejected', cancel: 'cancelled' },
  accepted: { start_preparing: 'preparing', cancel: 'cancelled' },
  preparing: { mark_ready: 'ready', cancel: 'cancelled' },
  ready: { complete: 'completed' },
  completed: {},
  cancelled: {},
  rejected: {},
}

export function allowedActions(status: Status) {
  return orderActions.filter(action => transitions[status][action] !== undefined)
}

export function nextStatus(status: Status, action: OrderAction): Status {
  const next = transitions[status][action]
  if (!next) {
    throw new OrderingError('INVALID_ACTION', 'Cannot apply ' + action + ' to a ' + status + ' order.')
  }
  return next
}

// Call while holding the row lock. A version supplied by a client may be stale.
export function checkVersion(resource: string, expectedVersion: number, currentVersion: number) {
  if (expectedVersion !== currentVersion) {
    throw new OrderingError('VERSION_CONFLICT', resource + ' changed. Refresh and review before retrying.',
      { expectedVersion, currentVersion })
  }
}
