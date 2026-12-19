import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const p = await (await b.newContext({ viewport: { width: 412, height: 915 } })).newPage();
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
await p.goto('http://localhost:8080/'); await p.waitForTimeout(2500);
const t0 = Date.now();
await p.evaluate(async () => {
  const blob = await (await fetch('real-test.jpg')).blob();
  await window.__mn.idbSet('photo', blob);
  window.__mn.S.photo = { w: 4080, h: 3072 };
  window.__mn.S.controls = Array.from({ length: 22 }, (_, i) => ({ id: 'c' + i, num: 175 + i, score: 1, img: [0, 0] }));
  const s = 4080 / 1400;
  await window.__mn.ocrClues([230 * s, 680 * s], [600 * s, 990 * s]);
});
console.log('ms', Date.now() - t0, '| toast', await p.textContent('#toast'));
console.log((await p.inputValue('#cluesText')).replace(/\n/g, ' | '));
console.log('errors', errors);
await b.close();
