import { databaseName, openDatabase } from '../src/index'
import { localUrl } from './local'
import { migrateDatabase } from './migrate'
import { seedDemo } from './seed'
import { showDemo } from './show'

const command = process.argv[2]
const url = localUrl('dev')
if (await databaseName(url) !== 'odyssey_dev') throw new Error('Expected development database')
const { db, close } = openDatabase(url)
try {
  if (command === 'migrate') {
    await migrateDatabase(db)
    console.log('Development schema is up to date.')
  } else if (command === 'seed') {
    const added = await seedDemo(db)
    console.log(added.length ? 'Added ' + added.join(', ') : 'Demo restaurants already exist. No changes.')
  } else if (command === 'show') {
    await showDemo(db)
  } else {
    throw new Error('Choose migrate, seed or show')
  }
} finally {
  await close()
}
