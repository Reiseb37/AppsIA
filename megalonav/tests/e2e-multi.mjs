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
page.on('console', (m) => { if (m.type() === 'error') errors.push('console ' + m.text()); });
await ctx.route(/data\.geopf\.fr|tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: tile }));
await ctx.route(/overpass|interpreter/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: osm }));
await page.goto('http://localhost:8080/');
await page.waitForFunction(() => window.__mn);
console.log('version', await page.textContent('#appVer'));
await page.evaluate(() => window.__mn.geo.setView([47.2525, 0.395], 13));
await page.click('#btnZone');
await page.waitForFunction(() => window.__mn.gridInfo, null, { timeout: 30000 });
const idle = () => page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
async function calibrate(k) {
  for (const c of pairs.cal) await page.evaluate(([px, ll]) => { const m = window.__mn; m.photo.fire('click', { latlng: L.latLng(-px[1], px[0]) }); m.geo.fire('click', { latlng: L.latLng(ll[0], ll[1]) }); }, [[c.px[0] * k, c.px[1] * k], c.ll]);
}
const tap = (p, k) => page.evaluate(([p, k]) => window.__mn.photo.fire('click', { latlng: L.latLng(-p[1] * k, p[0] * k) }), [p, k]);
// carte 1 (A3)
await page.click('[data-tab=calage]');
await page.setInputFiles('#filePhoto', '/home/user/megalonav/tests/fixtures/photo.jpg');
await page.waitForFunction(() => window.__mn.S.photo);
await calibrate(1);
await page.click('[data-tab=balises]');
await page.waitForFunction(() => !document.querySelector('#busy') || document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 90000 });
await page.waitForTimeout(600);
await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 90000 });
await page.evaluate(() => { const S = window.__mn.S; S.controls = S.controls.filter((c) => !c.auto); });
await page.click('[data-tool=start]');
await tap(pairs.startpx, 1);
for (let i = 0; i < 15; i++) { await page.click(i < 7 ? '[data-tool=c5]' : '[data-tool=c1]'); await tap(pairs.ctlpx[i], 1); await page.click('#ctlOk'); }
// carte 2 (A5, autre échelle)
await page.click('[data-tab=calage]');
await page.click('#tab-calage .btnSheetAdd');
await idle();
console.log('feuilles:', await page.evaluate(() => [...document.querySelector('#tab-calage .selSheet').options].map((o) => o.textContent).join(' | ')));
await page.setInputFiles('#filePhoto', '/tmp/e2e/photo_a5.jpg');
await page.waitForFunction(() => window.__mn.S.photo && window.__mn.S.photo.w < 2000);
await calibrate(0.6);
await page.click('[data-tab=balises]');
const shown = await page.evaluate(() => document.querySelectorAll('#photomap .mk-ctl.other').length);
console.log('balises de la carte 1 visibles sur la carte 2 :', shown);
for (let i = 15; i < pairs.ctlpx.length; i++) { await page.click('[data-tool=c1]'); await tap(pairs.ctlpx[i], 0.6); await page.click('#ctlOk'); }
console.log('balises:', await page.textContent('#ctlInfo'));
await page.screenshot({ path: '/tmp/e2e/multi-a5.png' });
// retour carte 1
await page.selectOption('#tab-balises .selSheet', '1');
await idle(); await page.waitForTimeout(300);
console.log('sur carte 1, balises de la carte 2 visibles :', await page.evaluate(() => document.querySelectorAll('#photomap .mk-ctl.other').length), '| photo w', await page.evaluate(() => window.__mn.S.photo.w));
const errs = await page.evaluate((ll) => window.__mn.S.controls.map((c, i) => window.__mn.geo.distance(L.latLng(c.geo[0], c.geo[1]), L.latLng(ll[i][0], ll[i][1]))), pairs.ctlll);
console.log('erreur balises (m): max', Math.max(...errs).toFixed(1));
await page.click('[data-tab=plan]');
await page.click('#btnPlan');
await page.waitForFunction(() => window.__mn.S.plan && window.__mn.S.plan.legs, null, { timeout: 120000 });
await idle();
console.log('plan :', await page.textContent('#planInfo'));
// rechargement : tout est gardé
await page.reload();
await page.waitForFunction(() => window.__mn && window.__mn.gridInfo, null, { timeout: 60000 });
await idle();
console.log('après rechargement :', await page.evaluate(() => ({ sheets: window.__mn.S.sheets.length, active: window.__mn.S.sheetId, ctl: window.__mn.S.controls.length, H: !!window.__mn.H })));
console.log('errors:', errors);
await browser.close();
