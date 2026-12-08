import { defineConfig } from 'tsup'

// Workspace packages ship TypeScript source, so they must be bundled, not left external.
export const workspaceNoExternal = ['@loom/database', '@loom/contracts']

export default defineConfig({
  entry: ['src/node.ts'],
  format: ['esm'],
  platform: 'node',
  outDir: 'dist',
  noExternal: workspaceNoExternal,
})
