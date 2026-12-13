import { chromium } from 'playwright-core';
import fs from 'fs';
const pairs = JSON.parse(fs.readFileSync('/home/user/megalonav/tests/fixtures/pairs.json'));
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, hasTouch: true });
const page = await ctx.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
await ctx.route(/data\.geopf\.fr|tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) }));
await page.goto('http://localhost:8080/'); await page.waitForFunction(() => window.__mn);
await page.click('[data-tab=calage]');
await page.setInputFiles('#fileGallery', '/home/user/megalonav/tests/fixtures/photo.jpg');
await page.waitForFunction(() => window.__mn.S.photo);
await page.click('[data-tab=balises]'); await page.waitForTimeout(300);
const tap = (p) => page.evaluate((p) => window.__mn.photo.fire('click', { latlng: L.latLng(-p[1], p[0]) }), p);
await page.click('[data-tool=c1]');
await tap(pairs.ctlpx[0]);
console.log('pavé ouvert', await page.isVisible('#ctlEdit'));
for (const k of '175') await page.click(`#ctlEdit [data-k="${k}"]`);
await page.click('#ctlOk');
await tap(pairs.ctlpx[1]); await page.click('#ctlEdit [data-k="1"]'); await page.click('#ctlEdit [data-k="8"]'); await page.click('#ctlEdit [data-k="0"]'); await page.click('#kpS5'); await page.click('#ctlOk');
// doublon refusé
await tap(pairs.ctlpx[2]); for (const k of '175') await page.click(`#ctlEdit [data-k="${k}"]`); await page.click('#ctlOk');
console.log('toast doublon:', await page.textContent('#toast'));
await page.click('#ctlEdit [data-k="back"]'); await page.click('#ctlEdit [data-k="6"]'); await page.click('#ctlOk');
// annuler une nouvelle
await tap(pairs.ctlpx[3]); await page.click('#ctlCancel');
console.log(await page.evaluate(() => window.__mn.S.controls.map((c) => c.num + ':' + c.score).join(' ')), '| info', await page.textContent('#ctlInfo'));
await tap(pairs.ctlpx[4]); await page.screenshot({ path: '/tmp/e2e/keypad.png' });
console.log('errors', errors);
await browser.close();
