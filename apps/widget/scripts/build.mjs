// Builds the loader and chat frame into dist/. The API origin is baked into the loader at build time.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const apiOrigin = process.env.WIDGET_API_ORIGIN ?? process.env.API_ORIGIN ?? 'http://localhost:4000';
if (!/^https?:\/\/[^/]+$/.test(apiOrigin))
  throw new Error(`WIDGET_API_ORIGIN must be an origin, got ${apiOrigin}`);
if (process.env.NODE_ENV === 'production' && !apiOrigin.startsWith('https://'))
  throw new Error('Production widget builds need an https API origin');

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
const common = { bundle: true, minify: true, format: 'iife', target: ['es2020'], legalComments: 'none' };
await build({
  ...common,
  entryPoints: ['src/loader.ts'],
  outfile: 'dist/loader.js',
  define: { __API_ORIGIN__: JSON.stringify(apiOrigin) },
});
await build({ ...common, entryPoints: ['src/frame.ts'], outfile: 'dist/frame.js' });
cpSync('public', 'dist', { recursive: true });
console.warn(`widget built for API ${apiOrigin}`);
