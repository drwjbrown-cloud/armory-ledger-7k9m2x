#!/usr/bin/env node
/**
 * Bundles index.html + css/styles.css + js/*.js into a single zero-dependency standalone HTML file.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const outPath = process.argv[2] || path.join(ROOT, 'dist', 'armory-ledger-standalone.html');

async function build() {
  let html = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  const css = await fs.readFile(path.join(ROOT, 'css', 'styles.css'), 'utf8');
  const cryptoJs = await fs.readFile(path.join(ROOT, 'js', 'crypto.js'), 'utf8');
  const valJs = await fs.readFile(path.join(ROOT, 'js', 'valuation.js'), 'utf8');
  const storageJs = await fs.readFile(path.join(ROOT, 'js', 'storage.js'), 'utf8');
  const gdriveJs = await fs.readFile(path.join(ROOT, 'js', 'gdrive-sync.js'), 'utf8');
  const appJs = await fs.readFile(path.join(ROOT, 'js', 'app.js'), 'utf8');

  html = html.replace(
    '<link rel="stylesheet" href="./css/styles.css" />',
    `<style>\n${css}\n</style>`
  );

  const combinedScripts = [
    '/* === js/crypto.js === */',
    cryptoJs,
    '/* === js/valuation.js === */',
    valJs,
    '/* === js/storage.js === */',
    storageJs,
    '/* === js/gdrive-sync.js === */',
    gdriveJs,
    '/* === js/app.js === */',
    appJs,
  ].join('\n\n');

  html = html.replace(
    /\s*<script src="\.\/js\/crypto\.js"><\/script>\s*<script src="\.\/js\/valuation\.js"><\/script>\s*<script src="\.\/js\/storage\.js"><\/script>\s*<script src="\.\/js\/gdrive-sync\.js"><\/script>\s*<script src="\.\/js\/app\.js"><\/script>/,
    `\n  <script>\n${combinedScripts}\n  </script>`
  );

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, html, 'utf8');
  console.log(`Built standalone bundle: ${outPath} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
