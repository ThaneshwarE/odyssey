import { expect, it } from 'vitest'
import { allowedActions, nextStatus, orderActions, type Status } from '@odyssey/domain'
import { orderStatus } from '@odyssey/db'

// An independent list of legal edges. Exercise every other pair as a rejection.
const valid = [
  ['pending', 'accept', 'accepted'],
  ['pending', 'reject', 'rejected'],
  ['pending', 'cancel', 'cancelled'],
  ['accepted', 'start_preparing', 'preparing'],
  ['accepted', 'cancel', 'cancelled'],
  ['preparing', 'mark_ready', 'ready'],
  ['preparing', 'cancel', 'cancelled'],
  ['ready', 'complete', 'completed'],
] as const

it.each(orderStatus.enumValues)('validates and advertises the same actions for %s', (status: Status) => {
  const edges = valid.filter(([from]) => from === status)
  expect(allowedActions(status).sort()).toEqual(edges.map(([, action]) => action).sort())
  for (const action of orderActions) {
    const edge = edges.find(([, candidate]) => candidate === action)
    if (edge) expect(nextStatus(status, action)).toBe(edge[2])
    else expect(() => nextStatus(status, action)).toThrow(/Cannot apply/)
  }
})
