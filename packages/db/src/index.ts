import { sql } from 'drizzle-orm'
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

// Accept both the top-level connection and a Drizzle transaction in shared helpers.
export type Database = PostgresJsDatabase<typeof schema>
export * from './schema'
export * from './validation'
export * from './configuration'
export * from './checkout'
export * from './orders'
export * from './catalog'
export * from './proposals'

// Each Worker request owns its connection. Never reuse sockets across requests.
export function openDatabase(url: string) {
  const client = postgres(url, {
    max: 1,
    connect_timeout: 4,
    prepare: false,
    fetch_types: false,
    onnotice: notice => {
      // Reapplying migrations reports existing metadata tables on each run.
      if (notice.code !== '42P06' && notice.code !== '42P07') console.warn(notice.message)
    },
  })
  return {
    db: drizzle(client, { schema }),
    close: () => client.end({ timeout: 1 }),
  }
}

export async function databaseName(url: string): Promise<string> {
  const { db, close } = openDatabase(url)
  try {
    const [row] = await db.execute<{ name: string }>(sql`select current_database() as name`)
    if (!row?.name) throw new Error('Database did not respond')
    return row.name
  } finally {
    await close()
  }
}
