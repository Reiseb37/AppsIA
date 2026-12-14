import { chromium } from 'playwright-core';
import fs from 'fs';
const pairs = JSON.parse(fs.readFileSync('/home/user/megalonav/tests/fixtures/pairs.json'));
const osm = fs.readFileSync('/home/user/megalonav/tests/fixtures/osm.json');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 } });
const page = await ctx.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
await ctx.route(/data\.geopf\.fr|tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) }));
await ctx.route(/overpass|interpreter/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: osm }));
await page.goto('http://localhost:8080/'); await page.waitForFunction(() => window.__mn);
await page.evaluate(() => window.__mn.geo.setView([47.2525, 0.395], 13));
await page.click('#btnZone'); await page.waitForFunction(() => window.__mn.gridInfo, null, { timeout: 30000 });
await page.click('[data-tab=calage]');
await page.setInputFiles('#fileGallery', '/home/user/megalonav/tests/fixtures/photo.jpg');
await page.waitForFunction(() => window.__mn.S.photo);
const errs = () => page.evaluate((ll) => { const m = window.__mn; return ll.ctlpx.map((p, i) => m.geo.distance(m.imgToGeo(p), L.latLng(ll.ctlll[i][0], ll.ctlll[i][1]))); }, pairs);
const stat = (e) => `moy ${(e.reduce((a, b) => a + b) / e.length).toFixed(1)} m, max ${Math.max(...e).toFixed(1)} m`;
// 2 points posés approximativement : 35 m et 25 m d'erreur
const off = [[0.0003, 0.0002], [-0.0002, -0.0003]];
const sel = [0, pairs.cal.length - 1];
await page.evaluate(() => { window.__fitDone = false; });
for (let k = 0; k < 2; k++) {
  const c = pairs.cal[sel[k]];
  await page.evaluate(([px, ll]) => { const m = window.__mn; m.photo.fire('click', { latlng: L.latLng(-px[1], px[0]) }); m.geo.fire('click', { latlng: L.latLng(ll[0], ll[1]) }); }, [c.px, [c.ll[0] + off[k][0], c.ll[1] + off[k][1]]]);
  if (k === 0) await page.waitForTimeout(100);
}
// erreur juste après 2 points (avant que l'ajustement ne finisse)
const t0 = Date.now();
await page.waitForFunction(() => window.__mn.S.cal.some((c) => c.fit) || /impossible|Déjà/.test(document.querySelector('#toast').textContent), null, { timeout: 60000 });
console.log('ajustement', Date.now() - t0, 'ms :', await page.textContent('#toast'));
console.log('après ajustement :', stat(await errs()));
// comparaison : sans ajustement
await page.click('#btnCalUndo'); await page.waitForTimeout(300);
console.log('2 points seuls  :', stat(await errs()));
await page.click('#btnFit'); await page.waitForFunction(() => window.__mn.S.cal.some((c) => c.fit), null, { timeout: 60000 });
console.log('bouton ✨       :', stat(await errs()));
console.log('errors', errors);
await browser.close();
