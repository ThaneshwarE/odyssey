import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { databaseName, openDatabase } from '../src/index'
import { localUrl } from './local'
import { migrateDatabase } from './migrate'
import { seedDemo } from './seed'

// A rollback-only fixture cannot be shared across connections. Each run creates
// one uniquely named database on the local test instance and drops only that database.
export async function withConcurrentDatabase(run: (url: string) => Promise<void>) {
  const testUrl = localUrl('test')
  if (await databaseName(testUrl) !== 'odyssey_test') throw new Error('Expected isolated test database')
  const admin = postgres(testUrl, { max: 1 })
  const name = 'odyssey_race_' + randomUUID().replaceAll('-', '')
  try {
    await admin`create database ${admin(name)}`
    try {
      const url = new URL(testUrl)
      url.pathname = '/' + name
      const setup = openDatabase(url.href)
      try {
        await migrateDatabase(setup.db)
        await seedDemo(setup.db)
      } finally {
        await setup.close()
      }
      await run(url.href)
    } finally {
      await admin`drop database ${admin(name)}`
    }
  } finally {
    await admin.end()
  }
}
