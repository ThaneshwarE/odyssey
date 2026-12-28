import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'

const action = process.argv[2]
if (!['up', 'down'].includes(action)) throw new Error('Expected up or down')
const native = process.platform === 'win32' && process.arch === 'x64' && !process.argv.includes('--docker')
const password = () => randomBytes(24).toString('hex')
if (!existsSync('.env') && action === 'up') {
  writeFileSync('.env', `DEV_PASSWORD=${password()}\nTEST_PASSWORD=${password()}\n`, { mode: 0o600 })
}
const { DEV_PASSWORD, TEST_PASSWORD } = parseEnv(readFileSync('.env', 'utf8'))
if (!DEV_PASSWORD || !TEST_PASSWORD || DEV_PASSWORD === TEST_PASSWORD) {
  throw new Error('Expected separate dev and test passwords in .env')
}

if (action === 'up') {
  // Wrangler only needs the development connection. Preserve other local secrets.
  const vars = 'apps/api/.dev.vars'
  const previous = existsSync(vars) ? readFileSync(vars, 'utf8') : ''
  const url = 'postgresql://odyssey:' + encodeURIComponent(DEV_PASSWORD) + '@127.0.0.1:55432/odyssey_dev'
  const lines = previous.split(/\r?\n/).filter(line => !line.startsWith('DATABASE_URL=') && line)
  writeFileSync(vars, [...lines, 'DATABASE_URL=' + url, ''].join('\n'), { mode: 0o600 })
}

if (!native) {
  const args = action === 'up' ? ['up', '-d', '--wait'] : ['down']
  execFileSync('docker', ['compose', ...args], { stdio: 'inherit', windowsHide: true })
} else {
  // The Windows package ships real PostgreSQL binaries. Nothing is installed as a service.
  const { pg_ctl, initdb } = await import('@embedded-postgres/windows-x64')
  const { default: postgres } = await import('postgres')
  const run = (program, args) => execFileSync(program, args, { stdio: 'inherit', windowsHide: true })
  mkdirSync('.postgres', { recursive: true })
  for (const [name, port, secret] of [['odyssey_dev', 55432, DEV_PASSWORD], ['odyssey_test', 55433, TEST_PASSWORD]]) {
    const dir = resolve('.postgres', name)
    const running = existsSync(dir + '/PG_VERSION') &&
      spawnSync(pg_ctl, ['-D', dir, 'status'], { windowsHide: true }).status === 0
    if (action === 'down') {
      if (running) run(pg_ctl, ['-D', dir, '-m', 'fast', '-w', 'stop'])
      continue
    }
    if (!existsSync(dir + '/PG_VERSION')) {
      const pwfile = dir + '.pw'
      writeFileSync(pwfile, secret + '\n', { mode: 0o600 })
      try {
        run(initdb, ['-D', dir, '-U', 'odyssey', '--auth=scram-sha-256', '--pwfile=' + pwfile,
          '--encoding=UTF8', '--locale=C'])
      } finally {
        unlinkSync(pwfile)
      }
    }
    if (!running) run(pg_ctl, ['-D', dir, '-l', dir + '.log', '-o', '-h 127.0.0.1 -p ' + port, '-w', 'start'])
    const sql = postgres({ host: '127.0.0.1', port, username: 'odyssey', password: secret, database: 'postgres', max: 1 })
    try {
      const rows = await sql`select 1 from pg_database where datname = ${name}`
      if (!rows.length) await sql`create database ${sql(name)}`
      console.log(name, 'listening on', port)
    } finally {
      await sql.end()
    }
  }
}
