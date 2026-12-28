import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

// Tooling only. The Worker receives its own binding and cannot see test credentials.
export function localUrl(target: 'dev' | 'test') {
  const config = parseEnv(readFileSync(new URL('../../../.env', import.meta.url), 'utf8'))
  const password = target === 'test' ? config.TEST_PASSWORD : config.DEV_PASSWORD
  if (!password) throw new Error('Run pnpm db:up to initialize local credentials')
  const port = target === 'test' ? 55433 : 55432
  return `postgresql://odyssey:${encodeURIComponent(password)}@127.0.0.1:${port}/odyssey_${target}`
}
