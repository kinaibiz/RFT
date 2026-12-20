// build.mjs — src を1つのHTMLにまとめ、Quest用（HTTPS配置）とPC用（ファイルで開く）を出力する
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
const root = path.dirname(new URL(import.meta.url).pathname);
const out = await build({
  entryPoints: [path.join(root, 'src/app.js')], bundle: true, format: 'iife', minify: true,
  legalComments: 'inline', target: ['chrome110'], write: false,
});
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const tpl = fs.readFileSync(path.join(root, 'src/template.html'), 'utf8');
const html = tpl.split('/*__BUNDLE__*/').join(js);
const ver = /APP_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(root, 'src/core.js'), 'utf8'))[1];

const q = path.join(root, 'dist/quest'), p = path.join(root, 'dist/pc');
fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
fs.mkdirSync(q, { recursive: true }); fs.mkdirSync(p, { recursive: true });
fs.writeFileSync(path.join(q, 'index.html'), html);
fs.writeFileSync(path.join(p, 'RFT_Frame.html'), html.replace(/<link rel="manifest"[^>]*>\n?/, ''));
fs.writeFileSync(path.join(q, 'sw.js'), fs.readFileSync(path.join(root, 'src/sw.js'), 'utf8').replace('__VERSION__', ver));
for (const f of ['manifest.webmanifest', 'icon-192.png', 'icon-512.png']) fs.copyFileSync(path.join(root, 'src', f), path.join(q, f));
console.log('built', ver, (html.length / 1024).toFixed(0) + ' KB');
