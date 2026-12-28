import { databaseName } from '../src/index'
import { localUrl } from './local'

for (const target of ['dev', 'test'] as const) {
  const actual = await databaseName(localUrl(target))
  if (actual !== 'odyssey_' + target) throw new Error('Unexpected database for ' + target)
  console.log('Connected to', actual)
}
