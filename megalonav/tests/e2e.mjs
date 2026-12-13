import { chromium } from 'playwright-core';
import fs from 'fs';
const pairs = JSON.parse(fs.readFileSync(new URL('./fixtures/pairs.json', import.meta.url)));
const osm = fs.readFileSync(new URL('./fixtures/osm.json', import.meta.url));
const tile = fs.readFileSync('/home/user/megalonav/icons/icon-192.png');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 1, geolocation: { latitude: pairs.ctlll[3][0] + 0.002, longitude: pairs.ctlll[3][1] }, permissions: ['geolocation'], acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console ' + m.text()); });
await ctx.route(/data\.geopf\.fr|tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: tile }));
await ctx.route(/overpass|interpreter/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: osm }));
await page.goto('http://localhost:8080/');
await page.waitForFunction(() => window.__mn);
const t0 = Date.now();
await page.evaluate(() => window.__mn.geo.setView([47.2525, 0.395], 13));
await page.click('#btnZone');
await page.waitForFunction(() => window.__mn.gridInfo, null, { timeout: 30000 });
console.log('zone', Date.now() - t0, 'ms', await page.textContent('#zoneInfo'));
await page.check('#chkGrid');
await page.screenshot({ path: 'shot-1-zone.png' });
// calage
await page.click('[data-tab=calage]');
await page.setInputFiles('#filePhoto', new URL('./fixtures/photo.jpg', import.meta.url).pathname);
await page.waitForFunction(() => window.__mn.S.photo);
for (const c of pairs.cal) {
  await page.evaluate(([px, ll]) => { const m = window.__mn; m.photo.fire('click', { latlng: L.latLng(-px[1], px[0]) }); m.geo.fire('click', { latlng: L.latLng(ll[0], ll[1]) }); }, [c.px, c.ll]);
}
await page.waitForTimeout(500);
console.log('calage:', await page.textContent('#calInfo'));
await page.screenshot({ path: 'shot-2-calage.png' });
// balises
await page.click('[data-tab=balises]');
await page.click('[data-tool=start]');
await page.evaluate((p) => window.__mn.photo.fire('click', { latlng: L.latLng(-p[1], p[0]) }), pairs.startpx);
for (let i = 0; i < pairs.ctlpx.length; i++) {
  await page.click(i < 7 ? '[data-tool=c5]' : '[data-tool=c1]');
  await page.evaluate((p) => window.__mn.photo.fire('click', { latlng: L.latLng(-p[1], p[0]) }), pairs.ctlpx[i]);
  await page.click('#ctlOk');
}
console.log('balises:', await page.textContent('#ctlInfo'));
await page.screenshot({ path: 'shot-3-balises.png' });
const errs = await page.evaluate((ll) => window.__mn.S.controls.map((c, i) => { const g = window.__mn.imgToGeo(c.img); return window.__mn.geo.distance(g, L.latLng(ll[i][0], ll[i][1])); }), pairs.ctlll);
console.log('erreur position balises (m): max', Math.max(...errs).toFixed(1), 'moy', (errs.reduce((a, b) => a + b) / errs.length).toFixed(1));
// plan
await page.click('[data-tab=plan]');
const t1 = Date.now();
await page.click('#btnPlan');
await page.waitForFunction(() => window.__mn.S.plan && window.__mn.S.plan.legs, null, { timeout: 120000 });
await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
console.log('plan', Date.now() - t1, 'ms :', await page.textContent('#planInfo'));
await page.screenshot({ path: 'shot-4-plan.png' });
// course
await page.click('[data-tab=course]');
for (const mode of ['direct', 'chemins', 'mixte']) {
  await page.click(`[data-mode=${mode}]`);
  await page.click('#btnGo');
  await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
  await page.waitForTimeout(300);
  console.log(mode, ':', await page.textContent('#hudTarget'), '|', await page.textContent('#hudLeg'));
  await page.screenshot({ path: `shot-5-course-${mode}.png` });
}
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnGpxLeg')]);
await dl.saveAs('leg.gpx');
await page.click('#btnPunch');
await page.click('#btnReplan');
await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
await page.waitForTimeout(300);
console.log('replan toast:', await page.textContent('#toast'));
await page.click('[data-tab=plan]');
const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#btnGpxPlan')]);
await dl2.saveAs('plan.gpx');
console.log('errors:', errors);
await browser.close();
