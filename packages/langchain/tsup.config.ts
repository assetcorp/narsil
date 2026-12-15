import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  dts: true,
  splitting: false,
  clean: true,
  treeshake: true,
  outExtension: () => ({ js: '.mjs' }),
  external: ['@delali/narsil', /^@delali\/narsil\//, '@langchain/core', /^@langchain\/core\//],
  noExternal: ['@delali/narsil-vector-store-shared'],
})
