import { chromium } from 'playwright-core';
import fs from 'fs';
const pairs = JSON.parse(fs.readFileSync(new URL('/home/user/megalonav/tests/fixtures/pairs.json', 'file://')));
const osm = fs.readFileSync(new URL('/home/user/megalonav/tests/fixtures/osm.json', 'file://'));
const tile = fs.readFileSync('/home/user/megalonav/icons/icon-192.png');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 1, geolocation: { latitude: pairs.ctlll[3][0] + 0.002, longitude: pairs.ctlll[3][1] }, permissions: ['geolocation'], acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.text().startsWith('DBG')) console.log('CONSOLE', m.text().slice(0, 200)); });
page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console ' + m.text()); });
await ctx.route(/data\.geopf\.fr|tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: tile }));
await ctx.route(/overpass|interpreter/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: osm }));
await page.goto('http://localhost:8080/');
await page.waitForFunction(() => window.__mn);
const t0 = Date.now();
await page.evaluate(() => window.__mn.geo.setView([47.2525, 0.395], 13));
await page.click('#tab-zone details.more summary'); await page.click('#btnZone');
await page.waitForFunction(() => window.__mn.gridInfo, null, { timeout: 30000 });
console.log('zone', Date.now() - t0, 'ms', await page.textContent('#zoneInfo'));
await page.check('#chkGrid');
await page.screenshot({ path: '/tmp/e2e/shot-1-zone.png' });
// calage
await page.click('[data-tab=calage]');
await page.setInputFiles('#filePhoto', new URL('/home/user/megalonav/tests/fixtures/photo.jpg', 'file://').pathname);
await page.waitForFunction(() => window.__mn.S.photo);
for (const c of pairs.cal) {
  await page.evaluate(([px, ll]) => { const m = window.__mn; m.photo.fire('click', { latlng: L.latLng(-px[1], px[0]) }); m.geo.fire('click', { latlng: L.latLng(ll[0], ll[1]) }); }, [c.px, c.ll]);
}
await page.waitForTimeout(500);
console.log('calage:', await page.textContent('#calInfo'));
await page.screenshot({ path: '/tmp/e2e/shot-2-calage.png' });
// balises
await page.click('[data-tab=balises]');
await page.waitForFunction(() => !document.querySelector('#busy') || document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 90000 });
await page.waitForTimeout(600);
await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 90000 });
await page.evaluate(() => { const S = window.__mn.S; S.controls = S.controls.filter((c) => !c.auto); });
await page.click('[data-tool=start]');
await page.evaluate((p) => window.__mn.photo.fire('click', { latlng: L.latLng(-p[1], p[0]) }), pairs.startpx);
for (let i = 0; i < pairs.ctlpx.length; i++) {
  await page.click(i < 7 ? '[data-tool=c5]' : '[data-tool=c1]');
  await page.evaluate((p) => window.__mn.photo.fire('click', { latlng: L.latLng(-p[1], p[0]) }), pairs.ctlpx[i]);
  await page.click('#ctlOk');
}
console.log('balises:', await page.textContent('#ctlInfo'));
await page.click('#btnDetect');
await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden') && window.__mn.forbidAuto, null, { timeout: 60000 });
await page.waitForTimeout(1500);
console.log('interdits:', await page.textContent('#forbidInfo'));
await page.screenshot({ path: '/tmp/e2e/shot-3b-interdits.png' });
await page.screenshot({ path: '/tmp/e2e/shot-3-balises.png' });
const errs = await page.evaluate((ll) => window.__mn.S.controls.map((c, i) => { const g = window.__mn.imgToGeo(c.img); return window.__mn.geo.distance(g, L.latLng(ll[i][0], ll[i][1])); }), pairs.ctlll);
console.log('erreur position balises (m): max', Math.max(...errs).toFixed(1), 'moy', (errs.reduce((a, b) => a + b) / errs.length).toFixed(1));
{ // verrouillage : pas de glisser, déplacement seulement via ✥ Déplacer
  const drag = await page.evaluate(() => [...document.querySelectorAll('.leaflet-marker-draggable')].length);
  const c0 = await page.evaluate(() => JSON.stringify(window.__mn.S.controls[0].img));
  await page.evaluate(() => { const c = window.__mn.S.controls[0]; const ms = []; window.__mn.photo.eachLayer((l) => { if (l.getLatLng && l.options.icon && l.options.icon.options.html && l.options.icon.options.html.includes('>' + c.num + '<')) ms.push(l); }); ms[0].fire('click'); });
  await page.waitForTimeout(200);
  const kp = await page.isVisible('#ctlEdit');
  await page.click('#ctlMove'); await page.waitForTimeout(200);
  const drag2 = await page.evaluate(() => [...document.querySelectorAll('.leaflet-marker-draggable')].length);
  await page.evaluate(() => { const c = window.__mn.S.controls[0]; window.__mn.photo.fire('click', { latlng: L.latLng(-(c.img[1] + 40), c.img[0] + 40) }); });
  await page.waitForTimeout(200);
  const c1 = JSON.stringify(await page.evaluate(() => window.__mn.S.controls[0].img));
  const n = await page.evaluate(() => window.__mn.S.controls.length);
  console.log('verrou: draggables', drag, '| clavier', kp, '| après Déplacer draggables', drag2, '| bougée', c0 !== c1, '| nb balises', n, '| toast', await page.textContent('#toast'));
  // on remet en place
  await page.evaluate((p) => { window.__mn.S.controls[0].img = JSON.parse(p); }, c0);
}
{ // indices
  await page.evaluate(() => { document.querySelector('#cluesBox').open = true; });
  const txt = await page.evaluate(() => window.__mn.S.controls.map((c) => `${c.num} : Rocher`).join('\n'));
  await page.fill('#cluesText', txt);
  await page.click('#btnCluesSave');
  console.log('indices:', await page.textContent('#cluesInfo'));
}
// plan
await page.click('[data-tab=plan]');
const t1 = Date.now();
await page.click('#btnPlan');
await page.waitForFunction(() => window.__mn.S.plan && window.__mn.S.plan.legs, null, { timeout: 120000 });
await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
console.log('plan', Date.now() - t1, 'ms :', await page.textContent('#planInfo'));
{ const dl = page.waitForEvent('download'); await page.click('#btnGpxPlan'); const d = await dl; await d.saveAs('/tmp/e2e/plan-clues.gpx'); }
{
  const o1 = await page.evaluate(() => window.__mn.S.plan.order.join(','));
  const arrows = await page.evaluate(() => document.querySelectorAll('.dirArrow').length);
  const big = await page.evaluate(() => document.querySelectorAll('.dirArrow.big').length);
  await page.screenshot({ path: '/tmp/e2e/arrows.png' });
  await page.click('#btnReverse'); await page.waitForTimeout(500);
  await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
  const o2 = await page.evaluate(() => window.__mn.S.plan.order.slice().reverse().join(','));
  console.log('inverse ok', o1 === o2, '| flèches', arrows, 'dont départ', big, '| toast', await page.textContent('#toast'), '| version visible', await page.isVisible('#appVer'), await page.textContent('#appVer'));
  await page.click('#btnReverse'); await page.waitForTimeout(500);
  await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
}
{ // plan perso : je touche 3 balises dans l'ordre (dont une 5 pts), j'en retire une, je valide
  const optOrder = await page.evaluate(() => window.__mn.S.plan.order.join(','));
  await page.click('#btnPerso');
  await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
  const nums = await page.evaluate(() => { const S = window.__mn.S; const cs = S.controls.slice(0, 4); return cs.map((c) => String(c.num)); });
  await page.evaluate(() => document.querySelector('#tab-plan .panel.sheet').classList.add('collapsed')); await page.waitForTimeout(200);
  const tap = async (n) => {
    await page.evaluate((n) => { const m = window.__mn; const c = m.S.controls.find((x) => String(x.num) === n); const el = [...document.querySelectorAll('#geomap .mk-ctl')].find((e) => e.textContent === n); m.geo.setView(m.geo.getCenter(), m.geo.getZoom(), { animate: false }); if (el) { const r = el.getBoundingClientRect(); const ll = m.geo.containerPointToLatLng([r.left + r.width / 2 - m.geo.getContainer().getBoundingClientRect().left, r.top + r.height / 2 - m.geo.getContainer().getBoundingClientRect().top]); m.geo.panTo(ll, { animate: false }); } }, n);
    await page.waitForTimeout(200);
    const box = await page.locator('#geomap .mk-ctl', { hasText: new RegExp('^' + n + '$') }).first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await page.waitForTimeout(250);
  };
  for (const n of nums) await tap(n);
  await tap(nums[3]); // retouche la dernière = retirée
  await tap(nums[1]); // retire celle du milieu
  await page.evaluate(() => document.querySelector('#tab-plan .panel.sheet').classList.remove('collapsed')); await page.waitForTimeout(200);
  const ordNow = async () => page.evaluate(() => (window.__mn.S.persoDraft || []).join(','));
  const before = await ordNow();
  await page.click('[data-tab=course]'); await page.waitForTimeout(300); await page.click('[data-tab=plan]'); await page.waitForTimeout(800);
  const afterTab = await ordNow(), boxTab = await page.isVisible('#persoBox');
  await page.reload(); await page.waitForTimeout(2500); await page.click('[data-tab=plan]');
  await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 }); await page.waitForTimeout(800);
  console.log('perso garde: onglet', afterTab === before && boxTab, '| rechargement', (await ordNow()) === before && await page.isVisible('#persoBox'), '| badges', await page.evaluate(() => document.querySelectorAll('.persoNum').length));
  const info = await page.textContent('#persoInfo');
  await page.screenshot({ path: '/tmp/e2e/perso.png' });
  const badges = await page.evaluate(() => document.querySelectorAll('.persoNum').length);
  await page.click('#btnPersoOk');
  await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
  const P = await page.evaluate(() => { const p = window.__mn.S.plan; return { order: p.order.map((id) => window.__mn.S.controls.find((c) => c.id === id).num).join(','), legs: p.legs.length, perso: p.perso, score: p.score, time: Math.round(p.time) }; });
  console.log('perso: choisies', nums.join(','), '| info', info.replace(/\s+/g, ' '), '| badges', badges, '| validé', JSON.stringify(P), '| toast', await page.textContent('#toast'));
  { // regarder une balise dans l'onglet Balises sans la changer ne doit pas effacer le circuit
    await page.click('[data-tab=balises]'); await page.waitForTimeout(1500);
    await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
    await page.locator('#photomap .mk-ctl').first().dispatchEvent('click'); await page.waitForTimeout(300);
    const kp = await page.isVisible('#ctlEdit');
    await page.click('#ctlOk'); await page.waitForTimeout(300);
    await page.click('[data-tab=plan]'); await page.waitForTimeout(500);
    console.log('perso après balises: pavé', kp, '| circuit gardé', await page.evaluate(() => !!(window.__mn.S.plan && window.__mn.S.plan.perso)));
  }
  // revenir au circuit optimal pour la suite
  await page.click('#btnPlan'); await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
  console.log('perso retour optimal', (await page.evaluate(() => window.__mn.S.plan.order.join(','))) === optOrder);
}
await page.screenshot({ path: '/tmp/e2e/shot-4-plan.png' });
{
  const [lat0, lon0] = pairs.origin, Z = pairs.zone;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110574;
  const legs = await page.evaluate(() => window.__mn.S.plan.legs.map((l) => l.pts));
  let inZone = 0, alongRoute = 0;
  for (const leg of legs) for (const [la, lo] of leg) {
    const x = (lo - lon0) * kx, y = (la - lat0) * ky;
    if (x > Z[0] + 15 && x < Z[1] - 15 && y > Z[2] + 15 && y < Z[3] - 15) inZone++;
  }
  // suivre la route interdite : segments de plus de 60 m le long de y=-1000 entre x=-500 et 1500
  for (const leg of legs) for (let i = 1; i < leg.length; i++) {
    const a = [(leg[i - 1][1] - lon0) * kx, (leg[i - 1][0] - lat0) * ky], b = [(leg[i][1] - lon0) * kx, (leg[i][0] - lat0) * ky];
    if (Math.abs(a[1] + 1000) < 12 && Math.abs(b[1] + 1000) < 12 && Math.min(a[0], b[0]) > -480 && Math.hypot(b[0] - a[0], b[1] - a[1]) > 60) alongRoute++;
  }
  console.log('points de trace dans la zone interdite :', inZone, '| segments le long de la route interdite :', alongRoute);
}
// zone trop petite : balises hors zone
await page.click('[data-tab=plan]'); await page.waitForTimeout(300);
const bb0 = await page.evaluate(() => { const b = { ...window.__mn.S.bbox }; const S = window.__mn.S; S.bbox = { s: b.s, w: b.w, n: b.n, e: (b.w + b.e) / 2 + 0.001 }; return b; });
await page.click('#btnPlan'); await page.waitForTimeout(800); await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
console.log('hors zone :', await page.textContent('#toast'), '| bouton étendre', await page.isVisible('#tab-plan .btnExtendZone'));
await page.evaluate((b) => { window.__mn.S.bbox = b; }, bb0);
// course + simulation
await page.click('[data-tab=course]');
const idle = () => page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 120000 });
await page.click('#tab-course details.more summary'); await page.check('#chkSim');
await page.waitForTimeout(300);
const box = await page.locator('#tab-course .slot').boundingBox();
console.log('box', JSON.stringify(box), await page.evaluate(([x,y]) => { const e = document.elementFromPoint(x,y); return e.tagName + '.' + e.className; }, [box.x + box.width * 0.3, box.y + box.height * 0.3]));
for (const [fx, fy] of [[0.3,0.3],[0.6,0.35],[0.4,0.6],[0.7,0.6],[0.2,0.5]]) {
  const ok = await page.evaluate(([x,y]) => document.elementFromPoint(x,y).classList.contains('leaflet-container'), [box.x + box.width*fx, box.y + box.height*fy]);
  if (ok) { await page.mouse.click(box.x + box.width*fx, box.y + box.height*fy); break; }
}
await page.waitForTimeout(300);
console.log('sim gps', await page.evaluate(() => JSON.stringify(window.__mn.gps || null)), '| info', await page.textContent('#gpsInfo'));
for (const mode of ['direct', 'chemins', 'mixte']) {
  await page.click(`[data-mode=${mode}]`);
  await page.waitForTimeout(200); await idle(); await page.waitForTimeout(300);
  console.log(mode, ':', await page.textContent('#hudTarget'), '|', await page.textContent('#hudLeg'));
}
await page.screenshot({ path: 'shot-sim-1.png' });
const h1 = await page.textContent('#hudTarget');
console.log('leg', await page.evaluate(() => window.__mn.S.race.target)); for (let k = 0; k < 3; k++) { await page.click('#btnSimStep'); await page.waitForTimeout(150); console.log('step toast', await page.textContent('#toast'), JSON.stringify(await page.evaluate(() => window.__mn.gps))); await idle(); }
await page.waitForTimeout(300);
console.log('après 3 avances :', h1, '→', await page.textContent('#hudTarget'));
await page.screenshot({ path: 'shot-sim-2.png' });
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnGpxLeg')]);
await dl.saveAs('/tmp/e2e/leg.gpx');
await page.click('#btnPunch'); await page.waitForTimeout(200); await idle(); await page.waitForTimeout(300);
console.log('après pointée :', await page.textContent('#hudTarget'), '|', await page.textContent('#hudLeg'));
await page.click('#btnReplan'); await idle(); await page.waitForTimeout(800); await idle(); await page.waitForTimeout(300);
{ const [d] = await Promise.all([page.waitForEvent('download'), page.click('#btnGpxRest')]); await d.saveAs('/tmp/e2e/rest.gpx'); console.log('gpx reste', d.suggestedFilename()); }
console.log('replan:', await page.textContent('#replanInfo'), '| target', await page.textContent('#hudTarget'), '|', await page.textContent('#hudLeg'));
await page.screenshot({ path: 'shot-replan.png' });
await page.click('#btnPrev'); await page.waitForTimeout(200); await idle(); await page.waitForTimeout(300);
console.log('prev:', await page.textContent('#hudTarget'), '| bouton', await page.textContent('#btnPunch'));
const vA = await page.evaluate(() => window.__mn.S.race.visited.length); await page.click('#btnPunch'); await page.waitForTimeout(200);
console.log('undo', vA, '→', await page.evaluate(() => window.__mn.S.race.visited.length), '|', await page.textContent('#btnPunch'));
await page.screenshot({ path: 'shot-undo.png' });
await page.click('#btnPrev'); await page.waitForTimeout(200); await idle(); await page.waitForTimeout(300);
console.log('prev2:', await page.textContent('#hudTarget'), '| bouton', await page.textContent('#btnPunch'));
const v0 = await page.evaluate(() => window.__mn.S.race.visited.length);
if ((await page.textContent('#btnPunch')).includes('Dé-pointer')) { await page.click('#btnPunch'); await page.waitForTimeout(200); }
console.log('visited', v0, '→', await page.evaluate(() => window.__mn.S.race.visited.length), '| bouton', await page.textContent('#btnPunch'));
await page.screenshot({ path: 'shot-undo.png' });
await page.click('#btnNext'); await page.waitForTimeout(200); await idle(); await page.waitForTimeout(300);
console.log('next:', await page.textContent('#hudTarget'));
{ const n = await page.evaluate(() => (window.__mn.S.race.track || []).length); const [d] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.getElementById('btnGpxTrack').click())]); await d.saveAs('/tmp/e2e/trace.gpx'); console.log('trace', n, 'points', d.suggestedFilename()); }
await page.click('#btnPocket'); await page.waitForTimeout(300);
await page.mouse.click(200, 300); await page.waitForTimeout(200);
const pv1 = await page.isVisible('#pocket');
await page.screenshot({ path: 'shot-poche.png' });
await page.mouse.move(200, 400); await page.mouse.down(); await page.waitForTimeout(2300); await page.mouse.up(); await page.waitForTimeout(200);
await page.waitForTimeout(800); await page.waitForFunction(() => document.querySelector('#busy').classList.contains('hidden'));
await page.screenshot({ path: 'shot-ouSuisJe.png' });
console.log('où suis-je : zoom', await page.evaluate(() => window.__mn.geo.getZoom()), '| hud', await page.textContent('#hudLeg'));
await page.click('#btnPocketFab'); await page.waitForTimeout(200); console.log('retour poche en 1 geste', await page.isVisible('#pocket'));
await page.mouse.move(200, 400); await page.mouse.down(); await page.waitForTimeout(2300); await page.mouse.up(); await page.waitForTimeout(800);
console.log('poche : reste après un toucher', pv1, '| texte', await page.textContent('#pkTarget'), '| quittée après appui long', !(await page.isVisible('#pocket')));
// pointage automatique
{
  const tgt = await page.evaluate(() => { const S = window.__mn.S; const c = S.controls.find((x) => x.id === S.race.target); return c ? { num: c.num, geo: c.geo } : null; });
  const v0 = await page.evaluate(() => window.__mn.S.race.visited.length);
  await page.evaluate((g) => window.__mn.simAt(g[0] + 0.00005, g[1]), tgt.geo);
  await page.waitForTimeout(21000);
  await page.evaluate((g) => window.__mn.simAt(g[0] + 0.0009, g[1]), tgt.geo);
  await page.waitForTimeout(500);
  console.log('auto-pointage', tgt.num, ':', v0, '→', await page.evaluate(() => window.__mn.S.race.visited.length), '|', await page.textContent('#toast'));
  { const r = await page.evaluate(() => { const m = window.__mn; m.S.race.paceS = [{ id: 'x', act: 45, plan: 20, from: 0 }]; m.showHome(); return [m.paceFactor(), m.planRemainMin()]; });
    await page.waitForTimeout(300); console.log('retard: facteur', r[0], 'reste', Math.round(r[1]), 'min |', await page.textContent('#hudHome'), '|', await page.textContent('#toast'));
    await page.evaluate(() => { window.__mn.S.race.paceS = []; }); }
}
await page.click('[data-tab=troncon]'); await page.waitForTimeout(300);
await page.locator('#segGrid button').nth(2).click(); await page.waitForTimeout(300); await idle(); await page.waitForTimeout(300);
console.log('seg', await page.textContent('#segInfo'));
await page.click('#segMode [data-mode=chemins]'); await page.waitForTimeout(300); await idle(); await page.waitForTimeout(300);
console.log('seg chemins', await page.textContent('#segInfo'));
{ const [d] = await Promise.all([page.waitForEvent('download'), page.click('#btnSegGpx')]); await d.saveAs('/tmp/e2e/seg.gpx'); console.log('seg gpx', d.suggestedFilename()); }
await page.screenshot({ path: 'shot-troncon.png' });
await page.click('[data-tab=course]'); await page.waitForTimeout(300);
await page.click('[data-tab=calage]'); await page.waitForTimeout(300);
await page.check('#chkAxes'); await page.waitForTimeout(800);
console.log('axes', await page.evaluate(() => document.querySelectorAll('.leaflet-axesPane-pane path').length), '| calage', await page.evaluate(() => window.__mn.S._kind + ' rmsH=' + (window.__mn.S._rmsH||0).toFixed(1)));
await page.screenshot({ path: 'shot-axes.png' });
await page.click('[data-tab=course]'); await page.waitForTimeout(300);
console.log('home', await page.textContent('#hudHome'));
await page.click('#btnNight'); await page.waitForTimeout(300); await page.screenshot({ path: 'shot-night.png' }); await page.click('#btnNight');
await page.click('[data-tab=zone]'); await page.waitForTimeout(1200); console.log('ready', await page.textContent('#readyInfo')); await page.screenshot({ path: 'shot-zone.png' });
await page.click('[data-tab=calage]'); await page.waitForTimeout(500); console.log('express', await page.textContent('#exStep'), '|', await page.textContent('#exGo')); await page.screenshot({ path: 'shot-calage.png' });
await page.click('[data-tab=balises]'); await page.waitForTimeout(500); await page.screenshot({ path: 'shot-balises.png' });
await page.click('[data-tab=calage]'); await page.waitForTimeout(300);
await page.click('#tab-calage details.more summary'); await page.click('#btnKeepRef'); await page.waitForTimeout(800);
console.log('ref toast', await page.textContent('#toast'));
await page.setInputFiles('#filePhoto', '/home/user/megalonav/tests/fixtures/photo.jpg'); await page.waitForTimeout(1500);
await page.click('[data-tab=calage]'); await page.waitForTimeout(800);
console.log('refPane canvas', await page.evaluate(() => !!document.querySelector('.leaflet-refPane-pane canvas')), '| same', await page.isChecked('#chkSame'), '| express', await page.textContent('#exStep'));
await page.screenshot({ path: 'shot-ref.png' });
await page.click('#btnAlign'); await page.waitForTimeout(600); await page.click('#alOk'); await page.waitForTimeout(2500);
console.log('après superposer : start', await page.evaluate(() => JSON.stringify(window.__mn.S.start)), '| express', await page.textContent('#exStep'));
for (const t of ['zone', 'calage', 'balises', 'plan', 'course', 'troncon']) {
  await page.click(`[data-tab=${t}]`); await page.waitForTimeout(600);
  await page.evaluate(() => { document.querySelectorAll('details.more').forEach((d) => { d.open = false; }); document.querySelectorAll('.panel').forEach((p) => { p.scrollTop = 0; }); document.querySelector('#toast').classList.remove('show'); });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `ui-${t}.png` });
}
console.log('fixed', await page.evaluate(() => localStorage.getItem('megalonav_fixed')));
{ // rythme réel : balise faite 50 % plus lentement que prévu
  await page.evaluate(() => { window.__mn.S.race.paceS = [{ id: 'x', act: 30, plan: 20, from: 0 }]; });
  await page.evaluate(() => window.__mn.showHome()); console.log('plan', await page.evaluate(() => { const p = window.__mn.S.plan; return p ? Object.keys(p).join(',') + ' legs ' + (p.legs && p.legs.length) : 'none'; }), 'facteur', await page.evaluate(() => window.__mn.paceFactor()), 'reste plan', await page.evaluate(() => window.__mn.planRemainMin()));
  console.log('rythme hud:', await page.textContent('#hudHome'));
}
await page.click('[data-tab=course]'); await page.waitForTimeout(300);
await page.click('#tab-course details.more summary'); await page.uncheck('#chkSim'); await page.waitForTimeout(200);
console.log('sim off', await page.textContent('#gpsInfo'));
console.log('errors:', errors);
await browser.close();
