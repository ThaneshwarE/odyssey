import assert from 'node:assert/strict'
import { openDatabase } from '@odyssey/db'
import { withConcurrentDatabase } from '../../../packages/db/scripts/concurrent'
import { operator } from './operator'

await withConcurrentDatabase(async url => {
  const left = openDatabase(url)
  const right = openDatabase(url)
  try {
    const alice = operator(left.db)
    const bob = operator(right.db)
    const path = 'orders/S-2003'
    const [a, b] = await Promise.all([alice('GET', path), bob('GET', path)])
    assert.equal(a.data.version, 1)
    assert.equal(b.data.version, 1)
    console.log('1. Both operators see S-2003 as pending, version 1.')
    console.log('   Allowed actions:', a.data.allowedActions)
    const race = await Promise.all([
      alice('POST', path + '/actions/accept', { expectedVersion: a.data.version }),
      bob('POST', path + '/actions/reject', { expectedVersion: b.data.version }),
    ])
    assert.deepEqual(race.map(r => r.status).sort(), [200, 409])
    console.log('2. Two actions, one version. Either request can win.')
    race.forEach((result, i) => console.log(i === 0 ? '   Alice (accept)' : '   Bob (reject)',
      result.status, result.data.message ?? result.data.status))
    const current = await alice('GET', path)
    assert.equal(current.data.version, 2)
    assert.equal(current.data.history.length, 2)
    console.log('3. Refresh to see the only saved change.')
    console.table(current.data.history)

    const mario = operator(left.db, 'demo-marios')
    const other = 'orders/M-1002'
    let order = (await mario('GET', other)).data
    console.log('4. A separate accepted order moves through the kitchen.')
    for (const action of ['start_preparing', 'mark_ready', 'complete']) {
      const response = await mario('POST', other + '/actions/' + action, { expectedVersion: order.version })
      assert.equal(response.status, 200)
      order = response.data
      console.log('  ', action, '→', order.status, 'version', order.version)
    }
    const invalid = await mario('POST', other + '/actions/cancel', { expectedVersion: order.version })
    assert.equal(invalid.status, 422)
    console.log('5. Cancellation after completion:', invalid.status, invalid.data.message)
  } finally {
    await Promise.all([left.close(), right.close()])
  }
})
console.log('Temporary database removed. The development orders are unchanged.')
