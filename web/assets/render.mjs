// Render the site icons and the link-card image from web/assets/src with a local Chromium.
// usage: node web/assets/render.mjs <puppeteer module path> <snapshot.json> [chromium path]
// Writes web/assets/og.png, apple-touch-icon.png and the icon sizes that pack.py turns into favicon.ico.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [modPath, snapPath, chrome = '/usr/bin/chromium'] = process.argv.slice(2);
const puppeteer = (await import(modPath)).default;
const data = JSON.parse(await fs.readFile(snapPath, 'utf8'));

// two real weeks at 3×: different markets, opposite sides, the closest finish (the site's proof-pair score)
const run = S => {
  let comp = 1; const pts = [{ x: 1, y: 0 }];
  for (let k = 1; k < S.length; k++) { comp *= Math.max(1 + 3 * (S[k] / S[k - 1] - 1), 0.05); pts.push({ x: S[k] / S[0], y: comp - (1 + 3 * (S[k] / S[0] - 1)) }); }
  const last = pts[pts.length - 1];
  return { pts, D: -last.y, move: last.x - 1 };
};
const weeks = Object.entries(data.markets).flatMap(([name, m]) => m.weeks.map(w => ({ name, ...run(w.S) })));
let best = null;
for (let i = 0; i < weeks.length; i++) for (let j = i + 1; j < weeks.length; j++) {
  const a = weeks[i], b = weeks[j]; if (a.name === b.name || a.D * b.D >= 0) continue;
  const s = Math.min(Math.abs(a.D), Math.abs(b.D)) * 100 - Math.abs(a.move - b.move) * 150;
  if (!best || s > best.s) best = { s, pair: [a, b] };
}

const browser = await puppeteer.launch({ browser: 'chrome', executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files'] });
const page = await browser.newPage();
const shot = async (file, w, h) => { await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 }); await page.screenshot({ path: path.join(HERE, file), clip: { x: 0, y: 0, width: w, height: h }, omitBackground: false }); };
const svg = async (src, size, file) => {
  const markup = await fs.readFile(path.join(HERE, 'src', src), 'utf8');
  await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${markup}`);
  await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
  await page.screenshot({ path: path.join(HERE, file), clip: { x: 0, y: 0, width: size, height: size }, omitBackground: true });
};
await svg('favicon-16.svg', 16, 'icon-16.png');
await svg('favicon-16-full.svg', 16, 'icon-16-full.png');
await svg('favicon.svg', 32, 'icon-32.png');
await svg('favicon.svg', 48, 'icon-48.png');
await svg('apple-touch-icon.svg', 180, 'apple-touch-icon.png');
await page.goto(pathToFileURL(path.join(HERE, 'src', 'og.html')).href);
await page.evaluate(pair => window.render(pair), best.pair);
await shot('og.png', 1200, 630);
await browser.close();
console.log(JSON.stringify({ pair: best.pair.map(w => w.name) }));
