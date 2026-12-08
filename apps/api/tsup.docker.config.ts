import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/docker.ts'],
  format: ['esm'],
  platform: 'node',
  noExternal: ['hono', '@hono/node-server'],
  outDir: '../../dist/docker',
})
