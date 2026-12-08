import { defineConfig } from 'tsup'
import { workspaceNoExternal } from './tsup.config.js'

export default defineConfig({
  entry: ['src/docker.ts'],
  format: ['esm'],
  platform: 'node',
  noExternal: ['hono', '@hono/node-server', 'zod', ...workspaceNoExternal],
  outDir: '../../dist/docker',
})
