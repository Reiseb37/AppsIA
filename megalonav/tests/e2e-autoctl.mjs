import { chromium } from 'playwright-core';
import fs from 'fs';
const pairs = JSON.parse(fs.readFileSync('/home/user/megalonav/tests/fixtures/pairs.json'));
const osm = fs.readFileSync('/home/user/megalonav/tests/fixtures/osm.json');
const tile = fs.readFileSync('/home/user/megalonav/icons/icon-192.png');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
await ctx.route(/data\.geopf\.fr|tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: tile }));
await ctx.route(/overpass|interpreter/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: osm }));
await page.goto('http://localhost:8080/');
await page.waitForFunction(() => window.__mn);
await page.evaluate(() => window.__mn.geo.setView([47.2525, 0.395], 13));
await page.click('#btnZone');
await page.waitForFunction(() => window.__mn.gridInfo, null, { timeout: 30000 });
await page.click('[data-tab=calage]');
await page.setInputFiles('#filePhoto', '/home/user/megalonav/tests/fixtures/photo.jpg');
await page.waitForFunction(() => window.__mn.S.photo);
for (const c of pairs.cal) await page.evaluate(([px, ll]) => { const m = window.__mn; m.photo.fire('click', { latlng: L.latLng(-px[1], px[0]) }); m.geo.fire('click', { latlng: L.latLng(ll[0], ll[1]) }); }, [c.px, c.ll]);
await page.click('[data-tab=balises]');
const t0 = Date.now();
await page.waitForFunction(() => window.__mn.forbidAuto && document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 90000 });
console.log('lecture', Date.now() - t0, 'ms');
console.log('toast:', await page.textContent('#toast'));
const det = await page.evaluate(() => window.__mn.S.controls.map((c) => c.geo));
let matched = 0, maxErr = 0;
const usedT = new Set();
for (const g of det) {
  let best = 1e9, bi = -1;
  pairs.ctlll.forEach((t, i) => { const d = Math.hypot((g[0] - t[0]) * 110574, (g[1] - t[1]) * 75500); if (d < best) { best = d; bi = i; } });
  if (best < 30 && !usedT.has(bi)) { matched++; usedT.add(bi); maxErr = Math.max(maxErr, best); }
}
console.log('balises détectées', det.length, '/ vraies', pairs.ctlll.length, '| bien placées', matched, '| erreur max', maxErr.toFixed(1), 'm');
console.log('info:', await page.textContent('#ctlInfo'), '|', await page.textContent('#forbidInfo'));
await page.screenshot({ path: '/tmp/e2e/autoctl.png' });
console.log('errors', errors);
await browser.close();
