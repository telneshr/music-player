// Builds lyrics-sources.js for the lyrics wallpaper: the app's Unison and Better Lyrics lookups as
// one plain script the wallpaper loads beside its own code (see wallpaper/sources.ts).
//   node build-wallpaper.mjs [folder to write it to]     (default: ../wallpaper-update)
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] || join(here, '..', 'wallpaper-update'));
await mkdir(out, { recursive: true });

// The wallpaper already loads js-yaml (as window.jsyaml): the bundle uses that copy.
const shim = join(here, 'wallpaper', '.jsyaml-shim.mjs');
await writeFile(shim, 'export const load = (...a) => globalThis.jsyaml.load(...a);\nexport const CORE_SCHEMA = undefined;\n');

await build({
  bundle: true,
  format: 'iife', // a classic script: Wallpaper Engine opens the wallpaper from file://
  target: ['es2022', 'chrome109'],
  legalComments: 'eof',
  logLevel: 'warning',
  charset: 'utf8',
  alias: { 'js-yaml': shim },
  entryPoints: [join(here, 'wallpaper', 'sources.ts')],
  outfile: join(out, 'lyrics-sources.js'),
});
console.log('Built', join(out, 'lyrics-sources.js'));
