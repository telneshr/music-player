// Writes ui/fonts/manrope.css and ui/fonts/cover-fonts.css from the files in this folder, with each
// font built in (a data: address) instead of a link to its .woff2 file. In the app's browser some
// .woff2 files were refused when read from the folder (net::ERR_ACCESS_DENIED, depending on the file),
// so the fonts come with the style files instead. Run after changing a font: node embed.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
for (const name of ['manrope.css', 'cover-fonts.css']) {
  const css = readFileSync(join(here, name), 'utf8').replace(/^﻿/, '');
  const out = css.replace(/url\('([a-z0-9-]+\.woff2)'\)/g, (_, file) =>
    `url('data:font/woff2;base64,${readFileSync(join(here, file)).toString('base64')}')`);
  writeFileSync(join(here, '..', name), '/* Made by fonts/src/embed.mjs from fonts/src/' + name + ': change that and run it again. */\n' + out);
  console.log(name, Math.round(out.length / 1024) + ' KB');
}
