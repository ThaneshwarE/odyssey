import { defineConfig } from 'orval'

export default defineConfig({
  odyssey: {
    input: './openapi.json',
    output: {
      client: 'fetch',
      headers: true,
      target: './apps/web/src/generated/api.ts',
      mode: 'single',
    },
  },
})
