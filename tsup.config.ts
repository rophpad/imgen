import { defineConfig } from 'tsup'

export default defineConfig({
  entry: [
    'index.ts',
    'assets.ts',
    'capture.ts',
    'css.ts',
    'deliver.ts',
    'dsl.ts',
    'encode.ts',
    'layout.ts',
    'measure.ts',
    'platform.ts',
    'render-canvas.ts',
    'types.ts',
  ],
  format: ['esm'],
  dts: true,
  clean: true,
  splitting: true,
  sourcemap: true,
  target: 'es2020',
})
