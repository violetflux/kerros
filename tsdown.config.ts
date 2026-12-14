import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.tsx', 'src/vite.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  deps: {
    onlyBundle: ['magic-string', '@jridgewell/sourcemap-codec'],
    neverBundle: ['react', 'use-sync-external-store', 'vite'],
  },
})
