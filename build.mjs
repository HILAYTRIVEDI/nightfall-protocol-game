// node build.mjs : packs the whole game into one file, "Nightfall Protocol.html", that opens with a double-click. Needs: npm i esbuild
import { build } from 'esbuild'; import { readFile, writeFile } from 'node:fs/promises';
const text = f => readFile(f, 'utf8'), b64 = async f => (await readFile(f)).toString('base64'), safe = s => s.replace(/<\/(script|style)/gi, '<\\/$1');
const strip = { name: 'nightfall', setup(b) {
  b.onResolve({ filter: /^three$/ }, () => ({ path: process.cwd() + '/vendor/three/three.module.min.js' })); b.onResolve({ filter: /^three\/addons\// }, a => ({ path: process.cwd() + '/vendor/three/addons/' + a.path.slice(13) }));
  b.onLoad({ filter: /js\/main\.js$/ }, async a => ({ contents: (await text(a.path)).replace(/ if \(new URLSearchParams[^\n]*test\.js[^\n]*/, ' }'), loader: 'js' })); } };
const js = (await build({ entryPoints: ['js/main.js'], bundle: true, minify: true, format: 'esm', target: 'es2022', charset: 'utf8', write: false, legalComments: 'inline', plugins: [strip] })).outputFiles[0].text;
if (js.includes('test.js')) throw new Error('test menu leaked into the package');
let fonts = await text('css/fonts.css'); for (const [m, f] of [...fonts.matchAll(/url\(\.\.\/(vendor\/[^)]+)\)/g)]) fonts = fonts.replace(m, `url(data:font/woff2;base64,${await b64(f)})`);
const css = fonts + (await build({ entryPoints: ['css/styles.css'], minify: true, write: false, charset: 'utf8' })).outputFiles[0].text;
const ids = JSON.parse(await text('audio/voice/manifest.json')), voices = {}; for (const id of ids) voices[id] = await b64(`audio/voice/${id}.mp3`);
const put = (h, re, v) => { if (!re.test(h)) throw new Error('no match ' + re); return h.replace(re, () => v); };
let h = await text('index.html'); h = put(h, /<link rel="stylesheet" href="\.\/css\/fonts\.css">\n/, ''); h = put(h, /<link rel="stylesheet" href="\.\/css\/styles\.css">/, `<style>${safe(css)}</style>`); h = put(h, /<!-- source build[\s\S]*?-->\n<script>[\s\S]*?<\/script>\n/, ''); h = put(h, /<script type="importmap">[\s\S]*?<\/script>/, '');
h = put(h, /<script type="module" src="[^"]*main\.js"><\/script>/, `<script>globalThis.NIGHTFALL_VOICES=${JSON.stringify(voices)}</script>\n<script type="module">${js}</script>`);
const ext = h.match(/(src|href)="(\.|http)[^"]*"/g); if (ext) throw new Error('still external: ' + ext); await writeFile('Nightfall Protocol.html', h); console.log('Nightfall Protocol.html', (h.length / 1e6).toFixed(1) + ' MB,', ids.length, 'voice lines');
