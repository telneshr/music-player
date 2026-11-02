// Builds the lyrics view into dist/: plain files with relative paths, no server needed.
//   dist/index.html + lyrics.js + lyrics.css   the view the Windows app loads
//   dist/demo.html  + demo.js                  the demo (simulated player and LRCLIB)
import { build } from 'esbuild';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'dist');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const common = {
  bundle: true,
  format: 'iife', // a classic script: works from file:// and from the app's virtual host alike
  target: ['es2022', 'chrome109'],
  legalComments: 'eof',
  logLevel: 'warning',
  charset: 'utf8',
};
await build({ ...common, entryPoints: [join(here, 'src/main.ts')], outfile: join(out, 'lyrics.js') });
await build({ ...common, entryPoints: [join(here, 'demo/demo.ts')], outfile: join(out, 'demo.js') });
await copyFile(join(here, 'src/lyrics.css'), join(out, 'lyrics.css'));
await copyFile(join(here, 'src/index.html'), join(out, 'index.html'));
await copyFile(join(here, 'demo/demo.html'), join(out, 'demo.html'));
console.log('Built', out);
