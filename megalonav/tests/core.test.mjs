import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTransform, applyH } from '../js/core/homography.js';
import { makeProjection, bearingXY } from '../js/core/geo.js';
import { C, costTable, DEFAULT_SETTINGS } from '../js/core/costs.js';
import { buildGrid, downsample } from '../js/core/raster.js';
import { costGrid, routeAStar, costsFrom, minOf, lineCost } from '../js/core/route.js';
import { optimize, evaluate } from '../js/core/optimizer.js';
import { buildGPX } from '../js/core/gpx.js';
import { classify, stitchRings, osmToFeatures } from '../js/core/osm.js';

test('homographie : retrouve une transformation projective exacte', () => {
  const Htrue = [0.9, 0.1, 100, -0.05, 1.1, 50, 1e-5, 2e-5, 1];
  const src = [[0, 0], [4000, 0], [4000, 3000], [0, 3000], [2000, 1500], [500, 2500]];
  const dst = src.map((p) => applyH(Htrue, p));
  const t = computeTransform(src, dst);
  assert.ok(t.rms < 1e-6, 'rms ' + t.rms);
  const q = applyH(t.H, [1234, 567]);
  const r = applyH(Htrue, [1234, 567]);
  assert.ok(Math.hypot(q[0] - r[0], q[1] - r[1]) < 1e-6);
  const back = applyH(t.Hinv, r);
  assert.ok(Math.hypot(back[0] - 1234, back[1] - 567) < 1e-6);
});

test('homographie : 3 points -> affine, bruit -> résidus', () => {
  const t = computeTransform([[0, 0], [10, 0], [0, 10]], [[5, 5], [25, 5], [5, 25]]);
  assert.equal(t.kind, 'affine');
  const p = applyH(t.H, [5, 5]);
  assert.ok(Math.abs(p[0] - 15) < 1e-9 && Math.abs(p[1] - 15) < 1e-9);
  const t2 = computeTransform([[0, 0], [10, 0], [10, 10], [0, 10], [5, 5]], [[0, 0], [10, 0], [10, 10], [0, 10], [5.5, 5]]);
  assert.ok(t2.rms > 0.05 && t2.rms < 1);
});

test('projection locale et azimut', () => {
  const p = makeProjection(47.26, 0.4);
  const [x, y] = p.toXY(47.27, 0.41);
  assert.ok(Math.abs(y - 1105.7) < 1 && Math.abs(x - 755) < 5);
  const [la, lo] = p.toLatLon(x, y);
  assert.ok(Math.abs(la - 47.27) < 1e-9 && Math.abs(lo - 0.41) < 1e-9);
  assert.equal(Math.round(bearingXY([0, 0], [10, 0])), 90);
  assert.equal(Math.round(bearingXY([0, 0], [0, -10])), 180);
});

// Terrain synthétique 1000 x 1000 m : forêt partout, un chemin en "U" par le bord,
// une rivière horizontale avec un pont, un bâtiment.
function scene() {
  const feats = [
    { kind: 'area', cls: C.FOREST, prio: 10, rings: [[[0, 0], [1000, 0], [1000, 1000], [0, 1000]]] },
    { kind: 'area', cls: C.BUILDING, prio: 40, rings: [[[400, 100], [600, 100], [600, 200], [400, 200]]] },
    { kind: 'line', cls: C.RIVER, width: 10, prio: 60, line: [[0, 500], [1000, 500]] },
    { kind: 'line', cls: C.PATH, width: 3, prio: 92, line: [[50, 50], [50, 950], [950, 950], [950, 50]] },
    { kind: 'line', cls: C.PATH, width: 3, prio: 92, line: [[800, 300], [800, 700]] }, // pont
  ];
  return buildGrid(feats, { minX: 0, minY: 0, maxX: 1000, maxY: 1000 }, 5);
}

test('rastérisation : classes attendues', () => {
  const g = scene();
  const at = (x, y) => g.cls[Math.floor(y / 5) * g.W + Math.floor(x / 5)];
  assert.equal(at(300, 300), C.FOREST);
  assert.equal(at(500, 150), C.BUILDING);
  assert.equal(at(300, 501), C.RIVER);
  assert.equal(at(800, 501), C.PATH);
  assert.equal(at(50, 400), C.PATH);
});

test('itinéraire : traverse la rivière par le pont, contourne le bâtiment', () => {
  const g = scene();
  const tab = costTable('mixte', DEFAULT_SETTINGS);
  const cost = costGrid(g, tab);
  const r = routeAStar(g, cost, minOf(tab), [300, 300], [300, 700]);
  // doit passer près du pont (x≈800) car la rivière est infranchissable
  // les seuls franchissements possibles sont les chemins en x=50 et x=800
  for (let i = 1; i < r.pts.length; i++) {
    const [a, b] = [r.pts[i - 1], r.pts[i]];
    if ((a[1] - 500) * (b[1] - 500) < 0) {
      const x = a[0] + ((500 - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
      assert.ok(Math.abs(x - 50) < 15 || Math.abs(x - 800) < 15, 'franchit en x=' + x);
    }
  }
  for (let i = 1; i < r.pts.length; i++) if (Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]) > 8) assert.ok(lineCost(g, cost, r.pts[i - 1], r.pts[i]) < Infinity);
  const r2 = routeAStar(g, cost, minOf(tab), [500, 50], [500, 250]);
  for (let i = 1; i < r2.pts.length; i++) assert.ok(lineCost(g, cost, r2.pts[i - 1], r2.pts[i]) < Infinity, 'pas à travers le bâtiment');
});

test('modes : "chemins" reste sur les chemins, "mixte" coupe à travers', () => {
  const g = scene();
  const tabM = costTable('mixte', DEFAULT_SETTINGS), tabC = costTable('chemins', DEFAULT_SETTINGS);
  const from = [60, 100], to = [940, 100];
  const rm = routeAStar(g, costGrid(g, tabM), minOf(tabM), from, to);
  const rc = routeAStar(g, costGrid(g, tabC), minOf(tabC), from, to);
  // chemin : remonte par le haut (y≈950) ; mixte : tout droit (contourne juste le bâtiment)
  assert.ok(Math.max(...rc.pts.map((p) => p[1])) > 900, 'chemins passe par le haut');
  assert.ok(Math.max(...rm.pts.map((p) => p[1])) < 400, 'mixte coupe en forêt');
  assert.ok(rm.lengthM < rc.lengthM);
});

test('Dijkstra : cohérent avec A*', () => {
  const g = scene();
  const tab = costTable('mixte', DEFAULT_SETTINGS);
  const cost = costGrid(g, tab);
  const [d] = costsFrom(g, cost, [300, 300], [[300, 700]]);
  const r = routeAStar(g, cost, minOf(tab), [300, 300], [300, 700]);
  assert.ok(Math.abs(d - r.costM) < 1e-3 * d);
  const gc = downsample(g, 2);
  const [d2] = costsFrom(gc, costGrid(gc, tab), [300, 300], [[300, 700]]);
  assert.ok(Math.abs(d2 - d) / d < 0.15, `coarse ${d2} vs fine ${d}`);
});

function brute(T, scores, s, f, budget) {
  const n = T.length;
  const cand = [...Array(n).keys()].filter((i) => i !== s && i !== f);
  let best = -Infinity;
  const used = new Array(n).fill(false);
  function rec(route) {
    const e = evaluate(T, scores, [...route, f], budget, 1);
    if (e.obj > best) best = e.obj;
    if (e.time > budget + 10) return;
    for (const c of cand) if (!used[c]) { used[c] = true; route.push(c); rec(route); route.pop(); used[c] = false; }
  }
  rec([s]);
  return best;
}

test('optimiseur : optimal sur petits cas aléatoires', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let trial = 0; trial < 15; trial++) {
    const n = 8;
    const P = Array.from({ length: n }, () => [rnd() * 100, rnd() * 100]);
    const T = P.map((a) => P.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]) / 5 + (a === b ? 0 : 1)));
    const scores = P.map((_, i) => (i === 0 ? 0 : rnd() < 0.3 ? 5 : 1));
    const budget = 40 + rnd() * 40;
    const res = optimize(T, scores, 0, 0, budget, { iterations: 800 });
    const opt = brute(T, scores, 0, 0, budget);
    assert.equal(res.obj, opt, `essai ${trial}: ${res.obj} vs ${opt}`);
  }
});

test('optimiseur : 29 postes, rapide et dans le budget', () => {
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const P = Array.from({ length: 30 }, () => [rnd() * 4000, rnd() * 3000]);
  const T = P.map((a) => P.map((b) => (Math.hypot(a[0] - b[0], a[1] - b[1]) * 1.4 * 8) / 1000 + (a === b ? 0 : 1)));
  const scores = P.map((_, i) => (i === 0 ? 0 : i <= 7 ? 5 : 1));
  const t0 = Date.now();
  const res = optimize(T, scores, 0, 0, 175);
  const ms = Date.now() - t0;
  assert.ok(ms < 5000, 'durée ' + ms);
  assert.ok(res.time <= 176 || res.obj > 0);
  assert.ok(new Set(res.route.slice(1, -1)).size === res.route.length - 2, 'pas de doublon');
  console.log(`  29 postes : ${res.score} pts en ${res.time.toFixed(1)} min, ${res.route.length - 2} postes, ${ms} ms`);
});

test('GPX valide', () => {
  const x = buildGPX('Test <&>', [{ name: 'T', pts: [[47.1, 0.4], [47.2, 0.5]] }], [{ name: '31 (5 pts)', lat: 47.1, lon: 0.4 }]);
  assert.ok(x.includes('<trkpt lat="47.1000000" lon="0.4000000">'));
  assert.ok(x.includes('Test &lt;&amp;&gt;'));
  assert.ok(x.includes('<wpt'));
});

test('OSM : classification et multipolygones', () => {
  assert.equal(classify({ highway: 'track' }, false).cls, C.ROAD_SMALL);
  assert.equal(classify({ landuse: 'forest' }, true).cls, C.FOREST);
  assert.equal(classify({ landuse: 'forest' }, false), null);
  assert.equal(classify({ barrier: 'fence' }, false).cls, C.FENCE);
  const rings = stitchRings([[[0, 0], [1, 0]], [[1, 1], [1, 0]], [[1, 1], [0, 1], [0, 0]]]);
  assert.equal(rings.length, 1);
  assert.equal(rings[0].length, 5);
  const proj = makeProjection(47, 0);
  const json = { elements: [
    { type: 'way', tags: { highway: 'path' }, geometry: [{ lat: 47, lon: 0 }, { lat: 47.001, lon: 0 }] },
    { type: 'relation', tags: { type: 'multipolygon', natural: 'wood' }, members: [
      { type: 'way', role: 'outer', geometry: [{ lat: 47, lon: 0 }, { lat: 47, lon: 0.01 }] },
      { type: 'way', role: 'outer', geometry: [{ lat: 47, lon: 0.01 }, { lat: 47.01, lon: 0.01 }, { lat: 47, lon: 0 }] },
    ] },
  ] };
  const f = osmToFeatures(json, proj);
  assert.equal(f.length, 2);
});

test('relief : une colline se contourne, le coût de pente est cohérent', async () => {
  const { slopeFactor } = await import('../js/core/route.js');
  assert.equal(slopeFactor(-0.05), 1);
  assert.ok(slopeFactor(0.1) > 1.3 && slopeFactor(-0.25) > 1.5);
  const g = buildGrid([{ kind: 'area', cls: C.MEADOW, prio: 10, rings: [[[0, 0], [1000, 0], [1000, 1000], [0, 1000]]] }], { minX: 0, minY: 0, maxX: 1000, maxY: 1000 }, 5);
  g.elev = new Float32Array(g.W * g.H);
  for (let r = 0; r < g.H; r++) for (let c = 0; c < g.W; c++) {
    const d = Math.hypot(c * 5 - 500, r * 5 - 500);
    g.elev[r * g.W + c] = 80 * Math.exp(-(d * d) / (2 * 150 * 150)); // colline de 80 m
  }
  const tab = costTable('mixte', DEFAULT_SETTINGS), cost = costGrid(g, tab);
  const r = routeAStar(g, cost, minOf(tab), [100, 500], [900, 500]);
  const maxDev = Math.max(...r.pts.map((p) => Math.abs(p[1] - 500)));
  assert.ok(maxDev > 100, 'contourne la colline : ' + maxDev);
  const flat = lineCost(g, cost, [100, 500], [900, 500]);
  let viaPath = 0;
  for (let i = 1; i < r.pts.length; i++) viaPath += lineCost(g, cost, r.pts[i - 1], r.pts[i]);
  assert.ok(viaPath < flat, `contour ${viaPath} < tout droit ${flat}`);
  assert.ok(Math.abs(viaPath - r.costM) / r.costM < 0.1, `estimation ${viaPath} vs A* ${r.costM}`);
});

test('interdictions : détection du violet, zone hachurée vs route, exclusion des cercles', async () => {
  const { detectForbidden, applyForbidden, F_ZONE, F_ROUTE, F_OFF } = await import('../js/core/forbid.js');
  const w = 400, h = 300, rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  const put = (x, y, col) => { const i = (y * w + x) * 4; rgba[i] = col[0]; rgba[i + 1] = col[1]; rgba[i + 2] = col[2]; };
  const MAG = [205, 60, 185];
  // zone quadrillée 100x80 px (deux familles de traits diagonaux tous les 6 px, comme sur les cartes)
  for (let y = 20; y < 100; y++) for (let x = 20; x < 120; x++) if ((x + y) % 6 === 0 || (x - y + 600) % 6 === 0) put(x, y, MAG);
  // route interdite : trait de 2 px de large
  for (let x = 150; x < 380; x++) for (let d = 0; d < 2; d++) put(x, 200 + d, MAG);
  // cercle de balise (doit être ignoré)
  for (let a = 0; a < 360; a++) put(Math.round(300 + 12 * Math.cos(a)), Math.round(80 + 12 * Math.sin(a)), MAG);
  // champ jaune et forêt verte (ne doivent pas être détectés)
  for (let y = 230; y < 290; y++) for (let x = 20; x < 120; x++) put(x, y, [250, 200, 60]);
  const res = detectForbidden(rgba, w, h, { mPerPx: 3, exclude: [{ x: 300, y: 80, rM: 45 }] });
  const big = res.comps.filter((c) => c.type !== F_OFF);
  assert.equal(big.length, 2, JSON.stringify(res.comps.map((c) => [c.type, c.area, c.thickM])));
  const zone = big.find((c) => c.type === F_ZONE), route = big.find((c) => c.type === F_ROUTE);
  assert.ok(zone && zone.bbox[0] <= 22 && zone.bbox[2] >= 116);
  assert.ok(route && route.bbox[1] >= 195);
  // application à une grille : photo px == m (Hinv identité, y inversé)
  const g = buildGrid([{ kind: 'line', cls: C.PATH, width: 3, prio: 92, line: [[150, 100], [380, 100]] }], { minX: 0, minY: 0, maxX: 400, maxY: 300 }, 5);
  const types = new Uint8Array(res.comps.length + 1);
  res.comps.forEach((c) => (types[c.id] = c.type));
  const Hinv = [1, 0, 0, 0, -1, 300, 0, 0, 1];
  applyForbidden(g, { labels: res.labels, raw1: res.raw1, w, h, scale: 1, types }, Hinv, [{ type: F_ZONE, kind: 'poly', xy: [[300, 250], [380, 250], [380, 290], [300, 290]] }]);
  const at = (x, y) => g.cls[Math.floor(y / 5) * g.W + Math.floor(x / 5)];
  assert.equal(at(70, 240), C.FORBIDDEN); // zone auto (y photo 60 -> y 240)
  assert.equal(at(250, 99), C.FORBIDDEN_ROUTE); // route auto sur le chemin (y photo 200 -> 100)
  assert.equal(at(340, 270), C.FORBIDDEN); // zone manuelle
  assert.equal(at(300, 220), C.UNKNOWN); // cercle ignoré
  // l'itinéraire contourne la zone et ne suit pas la route interdite
  const tab = costTable('mixte', DEFAULT_SETTINGS), cost = costGrid(g, tab);
  const r = routeAStar(g, cost, minOf(tab), [10, 240], [140, 240]);
  for (let i = 1; i < r.pts.length; i++) if (Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]) > 8) assert.ok(lineCost(g, cost, r.pts[i - 1], r.pts[i]) < Infinity);
  const r2 = routeAStar(g, cost, minOf(tab), [160, 100], [370, 100]);
  const onRoute = r2.pts.filter((p) => Math.abs(p[1] - 100) < 4).length;
  assert.ok(onRoute <= 3, 'ne suit pas la route interdite');
});

test('quadrillage brun sur jaune = zone, rayures simples = rien ; passage conseillé', async () => {
  const { detectForbidden, applyForbidden, F_ZONE, F_ROUTE } = await import('../js/core/forbid.js');
  const w = 300, h = 200, rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { rgba[4 * i] = 240; rgba[4 * i + 1] = 195; rgba[4 * i + 2] = 70; rgba[4 * i + 3] = 255; } // jaune
  const put = (x, y, c) => { const i = (y * w + x) * 4; rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; };
  // quadrillage brun (violet imprimé sur jaune) en diagonale, pas de 8 px, zone 120x120
  for (let y = 40; y < 160; y++) for (let x = 20; x < 140; x++) if ((x + y) % 8 < 2 || (x - y + 400) % 8 < 2) put(x, y, [150, 60, 40]);
  // rayures vertes dans une seule direction (végétation)
  for (let y = 40; y < 160; y++) for (let x = 170; x < 290; x++) if ((x + y) % 8 < 2) put(x, y, [60, 140, 60]);
  const res = detectForbidden(rgba, w, h, { mPerPx: 3 });
  const zones = res.comps.filter((c) => c.type === F_ZONE);
  assert.equal(zones.length, 1, JSON.stringify(res.comps.map((c) => [c.type, c.bbox, c.hatch && c.hatch.toFixed(2)])));
  assert.ok(zones[0].bbox[0] < 40 && zones[0].bbox[2] > 120 && zones[0].bbox[2] < 165);
  // passage conseillé : rétablit le terrain sous une route interdite
  const g = buildGrid([], { minX: 0, minY: 0, maxX: 200, maxY: 200 }, 5);
  applyForbidden(g, null, null, [
    { type: F_ZONE, kind: 'line', xy: [[0, 100], [200, 100]] },
    { type: 0, kind: 'pass', xy: [[100, 100]] },
  ]);
  const at = (x, y) => g.cls[Math.floor(y / 5) * g.W + Math.floor(x / 5)];
  assert.equal(at(50, 100), C.FORBIDDEN);
  assert.equal(at(100, 100), C.UNKNOWN);
  const tab = costTable('mixte', DEFAULT_SETTINGS), cost = costGrid(g, tab);
  const r = routeAStar(g, cost, minOf(tab), [30, 40], [30, 160]);
  assert.ok(r.pts.some((p) => Math.abs(p[0] - 100) < 20 && Math.abs(p[1] - 100) < 20), 'franchit au passage');
});

test('calage 2 points : similitude avec inversion de l’axe y', async () => {
  const { similarity } = await import('../js/core/homography.js');
  // photo tournée de 90° : px x -> nord, px y -> est ; 1 px = 2 m
  const f = ([x, y]) => [y * 2 + 100, x * 2 - 50];
  const src = [[10, 20], [300, 150]];
  const t = computeTransform(src, src.map(f));
  assert.equal(t.kind, 'similitude');
  const q = applyH(t.H, [77, 88]), r = f([77, 88]);
  assert.ok(Math.hypot(q[0] - r[0], q[1] - r[1]) < 1e-6, JSON.stringify([q, r]));
  assert.ok(similarity);
});

test('voie interdite ×××× : croix alignées reliées en un trait continu ; bord et textes ignorés', async () => {
  const { detectForbidden, F_ROUTE, F_ZONE } = await import('../js/core/forbid.js');
  const w = 600, h = 400, rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  const put = (x, y, col) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; rgba[i] = col[0]; rgba[i + 1] = col[1]; rgba[i + 2] = col[2]; };
  const MAG = [205, 60, 185];
  // 9 croix de 12 px tous les 25 px (75 m) le long d’une diagonale douce
  for (let k = 0; k < 9; k++) {
    const cx = 60 + k * 25, cy = 150 + k * 6;
    for (let d = -6; d <= 6; d++) for (let e = 0; e < 2; e++) { put(cx + d + e, cy + d, MAG); put(cx + d + e, cy - d, MAG); }
  }
  // tache violette collée au bord de la photo
  for (let y = 0; y < 40; y++) for (let x = 560; x < 600; x++) put(x, y, MAG);
  const res = detectForbidden(rgba, w, h, { mPerPx: 3 });
  const chains = res.comps.filter((c) => c.chain);
  assert.equal(chains.length, 1, JSON.stringify(chains));
  // la voie est continue entre deux croix (milieu entre la 4e et la 5e)
  const mx = Math.round(60 + 3.5 * 25), my = Math.round(150 + 3.5 * 6);
  let hit = false;
  for (let d = -2; d <= 2; d++) if (res.raw1[(my + d) * w + mx]) hit = true;
  assert.ok(hit, 'trait continu entre les croix');
  assert.ok(res.comps.every((c) => !(c.bbox[0] >= 550 && c.type === F_ZONE)), 'bord ignoré');
  assert.ok(res.comps.some((c) => c.type === F_ROUTE));
});

test('balises : cercles violets détectés, petits « 0 » des numéros ignorés', async () => {
  const { detectControls } = await import('../js/core/controls.js');
  const w = 500, h = 400, rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  const put = (x, y, col) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; rgba[i] = col[0]; rgba[i + 1] = col[1]; rgba[i + 2] = col[2]; };
  const ring = (cx, cy, r, col, th = 2) => { for (let a = 0; a < 720; a++) for (let t = 0; t < th; t++) put(Math.round(cx + (r + t) * Math.cos((a * Math.PI) / 360)), Math.round(cy + (r + t) * Math.sin((a * Math.PI) / 360)), col); };
  const MAG = [200, 60, 200];
  const truth = [[80, 80], [250, 120], [400, 300], [150, 300]];
  for (const [x, y] of truth) ring(x, y, 14, MAG);
  // chiffres « 0 » plus petits à côté des cercles
  for (const [x, y] of truth) ring(x + 26, y, 5, MAG);
  const found = detectControls(rgba, w, h, 2.2);
  assert.equal(found.length, truth.length, JSON.stringify(found.map((c) => [c.x, c.y, c.r])));
  for (const [x, y] of truth) assert.ok(found.some((c) => Math.hypot(c.x - x, c.y - y) <= 3));
});

test('ajustement auto : la photo se recale sur les routes après un calage grossier', async () => {
  const { autoFit, roadDistance } = await import('../js/core/autofit.js');
  // grille 2 km × 2 km avec un réseau de chemins irrégulier
  const lines = [[[0, 300], [2000, 420]], [[0, 1300], [2000, 1150]], [[400, 0], [520, 2000]], [[1500, 0], [1380, 2000]], [[0, 0], [2000, 2000]], [[200, 1900], [1900, 700]]];
  const g = buildGrid(lines.map((l) => ({ kind: 'line', cls: C.PATH, width: 3, prio: 92, line: l })), { minX: 0, minY: 0, maxX: 2000, maxY: 2000 }, 5);
  const dist = roadDistance(g, new Set([C.PATH]), 150);
  // vraie photo : 1 px = 1 m, y inversé ; points pris sur les chemins
  const Htrue = [1, 0, 0, 0, -1, 2000, 0, 0, 1];
  const inv = (x, y) => [x, 2000 - y];
  const pts = [];
  for (const [[x0, y0], [x1, y1]] of lines) for (let t = 0; t <= 1; t += 0.01) pts.push(inv(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t));
  // calage grossier : décalé de 40 m, tourné de 2°, échelle +3 %
  const a = (2 * Math.PI) / 180, k = 1.03;
  const H0 = [k * Math.cos(a), k * Math.sin(a), 40, k * Math.sin(a), -k * Math.cos(a), 2000 - 30, 0, 0, 1];
  const r = autoFit(pts, H0, g, dist, [], { size: { w: 2000, h: 2000 }, maxM: 120 });
  assert.ok(r.after < r.before / 3, JSON.stringify([r.before, r.after]));
  for (const p of [[300, 300], [1700, 1700], [1000, 1000]]) {
    const q = applyH(r.H, p), t = applyH(Htrue, p);
    assert.ok(Math.hypot(q[0] - t[0], q[1] - t[1]) < 15, JSON.stringify([p, q, t]));
  }
});

test('correction des plis : points exacts, aller-retour stable, décalage réduit', async () => {
  const m = await import('../js/core/homography.js');
  const H = [1, 0, 0, 0, -1, 0, 0, 0, 1];
  const src = [[0, 0], [2000, 0], [0, 1000], [2000, 1000], [800, 500], [1200, 500], [1000, 0], [1000, 1000]];
  const truth = (p) => [p[0] + (p[0] > 1000 ? 30 * Math.min(1, (p[0] - 1000) / 200) : 0), -p[1]];
  const d = src.map((p) => { const t = truth(p); return [t[0] - p[0], t[1] + p[1]]; });
  const W = m.fitWarp(src, d);
  for (const p of src) { const f = m.fwdWarp(H, W, p), t = truth(p); assert.ok(Math.hypot(f[0] - t[0], f[1] - t[1]) < 0.01); }
  const p = [1500, 300], f = m.fwdWarp(H, W, p), t = truth(p);
  assert.ok(Math.hypot(f[0] - t[0], f[1] - t[1]) < 5, 'décalage réduit');
  const b = m.invWarp(H, W, f);
  assert.ok(Math.hypot(b[0] - p[0], b[1] - p[1]) < 0.05, 'aller-retour');
});

test('végétation verte dense lue sur la photo : l’itinéraire la contourne', async () => {
  const { vegLevels, applyForbidden } = await import('../js/core/forbid.js');
  // photo 400×300 px = 400×300 m : fond blanc, bloc vert foncé ISOM au centre (x 150..250, y 0..220)
  const w = 400, h = 300, rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < 220; y++) for (let x = 150; x < 250; x++) { const i = 4 * (y * w + x); rgba[i] = 61; rgba[i + 1] = 165; rgba[i + 2] = 50; }
  const veg = vegLevels(rgba, w, h, 1);
  assert.equal(veg[100 * w + 200], 3);
  assert.equal(veg[100 * w + 50], 0);
  const g = buildGrid([{ kind: 'area', cls: C.FOREST, prio: 10, rings: [[[0, 0], [400, 0], [400, 300], [0, 300]]] }], { minX: 0, minY: 0, maxX: 400, maxY: 300 }, 5);
  const Hinv = [1, 0, 0, 0, -1, 300, 0, 0, 1];
  applyForbidden(g, { labels: new Uint16Array(w * h), raw1: new Uint8Array(w * h), w, h, scale: 1, types: new Uint8Array(2), veg }, Hinv, []);
  const cell = (x, y) => g.cls[Math.floor((y - g.y0) / g.cell) * g.W + Math.floor((x - g.x0) / g.cell)];
  assert.equal(cell(200, 200), C.VEG_FIGHT); // photo y 100 -> local y 200
  assert.equal(cell(50, 200), C.FOREST);
  for (const mode of ['direct', 'mixte']) {
    const tab = costTable(mode, DEFAULT_SETTINGS);
    const cost = costGrid(g, tab);
    const r = routeAStar(g, cost, minOf(tab), [120, 200], [280, 200]);
    const inside = r.pts.filter(([x, y]) => x > 165 && x < 235 && y > 90).length;
    assert.equal(inside, 0, mode + ' traverse le vert dense');
  }
});
