// Only the two original fixtures in this checkout's local development database.
import postgres from 'postgres'
import { localUrl } from './local'

const mario = ['marios', 'M-1002', 'accepted'] as const
const sakura = ['sakura', 'S-2003', 'pending'] as const
const options = { '1': [mario], '2': [sakura], '3': [mario, sakura] }

async function reset() {
  const choice = process.argv[2]
  const selection = choice === '1' || choice === '2' || choice === '3' ? options[choice] : undefined
  if (!selection) throw new Error('Use Reset Odyssey Orders.bat to select a sample order.')
  const sql = postgres(localUrl('dev'), { max: 1, connect_timeout: 4 })
  try {
    await sql.begin(async tx => {
      await tx`set local lock_timeout = '4s'`
      const [db] = await tx`select current_database() as name`
      if (db?.name !== 'odyssey_dev') throw new Error('Unexpected database')
      for (const [restaurant, id, original] of selection) {
        await tx`
          update agent_proposals set status = 'cancelled'
          where restaurant_id = ${restaurant} and order_id = ${id} and status = 'pending'`
        const result = await tx`
          update orders set status = ${original}, version = 1
          where restaurant_id = ${restaurant} and id = ${id}
            and idempotency_key = ${'seed-' + id} and quote_id = ${'Q-' + id}
            and exists (select 1 from order_events where restaurant_id = ${restaurant}
              and order_id = ${id} and version = 1 and to_status = ${original})
          returning id`
        if (result.length !== 1) throw new Error('Cannot verify the sample order')
        await tx`delete from order_events where restaurant_id = ${restaurant}
          and order_id = ${id} and version > 1`
      }
    })
    for (const [, id, status] of selection) console.log(id, 'is now', status)
    console.log('Press Ctrl+R in your Odyssey browser tab to see the reset.')
  } finally {
    await sql.end()
  }
}

reset().catch(error => {
  console.error('Reset failed. Make sure Open Odyssey is running and try again.', error.code ?? 'Could not verify the sample order.')
  process.exitCode = 1
})
