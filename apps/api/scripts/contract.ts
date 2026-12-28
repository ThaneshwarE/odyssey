import { writeFile } from 'node:fs/promises'
import app, { contract } from '../src/index'

const spec = app.getOpenAPI31Document(contract)
await writeFile(new URL('../../../openapi.json', import.meta.url), JSON.stringify(spec, null, 2) + '\n')
