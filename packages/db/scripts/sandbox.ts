import { databaseName, openDatabase, type Database } from '../src/index'
import { localUrl } from './local'
import { migrateDatabase } from './migrate'
import { seedDemo } from './seed'

// Used only by tests and the local demonstration. No caller supplies a connection URL.
export async function openTestDatabase() {
  const url = localUrl('test')
  if (await databaseName(url) !== 'odyssey_test') throw new Error('Expected isolated test database')
  const connection = openDatabase(url)
  try {
    await migrateDatabase(connection.db)
    return connection
  } catch (error) {
    await connection.close()
    throw error
  }
}

export async function withFixtures(db: Database, run: (tx: Database) => Promise<void>) {
  const finished = new Error('Rollback example')
  try {
    await db.transaction(async tx => {
      await seedDemo(tx)
      await run(tx)
      throw finished
    })
  } catch (error) {
    if (error !== finished) throw error
  }
}
