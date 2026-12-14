import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await browser.newContext()).newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
await page.route(/data\.geopf\.fr|tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) }));
await page.goto('http://localhost:8080/'); await page.waitForFunction(() => window.__mn);
const hm = (min) => { const t = new Date(Date.now() + min * 60000); return String(t.getHours()).padStart(2,'0') + ':' + String(t.getMinutes()).padStart(2,'0'); };
await page.click('[data-tab=plan]');
for (const [label, fin, durv] of [['arrivée +136 min, durée vide', hm(136), ''], ['arrivée +136 min, durée 180', hm(136), '180'], ['arrivée +300 min (après minuit possible)', hm(300), ''], ['pas d’heure, durée vide', '', '']]) {
  await page.fill('#setDuration', durv); await page.dispatchEvent('#setDuration', 'change');
  await page.fill('#tab-plan .setFinishAt', fin); await page.dispatchEvent('#tab-plan .setFinishAt', 'change');
  const r = await page.evaluate(() => document.querySelector('#chrono').textContent);
  await page.waitForTimeout(1100);
  console.log(label, '| chrono', await page.textContent('#chrono'));
}
console.log('errors', errors); await browser.close();
