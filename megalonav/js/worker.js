// Web Worker : construction de la grille, itinéraires, matrice et optimisation.
import { makeProjection } from './core/geo.js';
import { osmToFeatures } from './core/osm.js';
import { buildGrid, downsample } from './core/raster.js';
import { costTable } from './core/costs.js';
import { costGrid, routeAStar, costsFrom, minOf, lineCost } from './core/route.js';
import { optimize } from './core/optimizer.js';
import { applyForbidden } from './core/forbid.js';
import { buildElevation, decodeTerrarium, TERRARIUM } from './core/elev.js';

async function fetchTerrarium(z, x, y) {
  const r = await fetch(TERRARIUM.replace('{z}', z).replace('{x}', x).replace('{y}', y));
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const bmp = await createImageBitmap(await r.blob());
  const cv = new OffscreenCanvas(256, 256);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  return decodeTerrarium(ctx.getImageData(0, 0, 256, 256).data);
}

let grid = null, coarse = null, baseCls = null;
const cache = new Map(); // clé mode+réglages -> {cost, ccost, table}

function costsFor(mode, settings) {
  const key = mode + JSON.stringify(settings);
  if (!cache.has(key)) {
    const table = costTable(mode, settings);
    cache.set(key, { table, cost: costGrid(grid, table), ccost: costGrid(coarse, table), min: minOf(table) });
    if (cache.size > 6) cache.delete(cache.keys().next().value);
  }
  return cache.get(key);
}

const handlers = {
  async build({ osm, origin, bboxXY, cell, relief }) {
    const proj = makeProjection(origin.lat0, origin.lon0);
    const feats = osmToFeatures(osm, proj);
    grid = buildGrid(feats, bboxXY, cell || 5);
    let elev = { ok: false };
    if (relief !== false) {
      try { elev = await buildElevation(grid, proj, fetchTerrarium); } catch (e) { elev = { ok: false, error: e.message }; }
    }
    baseCls = grid.cls.slice();
    coarse = downsample(grid, 2);
    cache.clear();
    return { W: grid.W, H: grid.H, cell: grid.cell, x0: grid.x0, y0: grid.y0, features: feats.length, cls: grid.cls.slice(), elev };
  },

  // Interdictions de la carte de course (auto + manuelles) appliquées sur la grille de base
  forbid({ auto, Hinv, manual, sheets }) {
    if (!grid) throw new Error('Zone non chargée');
    grid.cls.set(baseCls);
    // plusieurs feuilles (A3 + A5…) : on applique les interdits de chacune
    const list = sheets || [{ auto, Hinv, manual }];
    for (const sh of list) applyForbidden(grid, sh.auto, sh.Hinv, sh.manual || []);
    coarse = downsample(grid, 2);
    cache.clear();
    let nz = 0, nr = 0;
    for (const v of grid.cls) { if (v === 20) nz++; else if (v === 21) nr++; }
    return { zoneM2: nz * grid.cell * grid.cell, routeCells: nr, cls: grid.cls.slice() };
  },

  // Tronçon : {mode, from, to, settings} -> {pts, lengthM, minutes}
  route({ mode, from, to, settings }) {
    if (!grid) throw new Error('Zone non chargée');
    const c = costsFor(mode, settings);
    const mix = costsFor('mixte', settings);
    if (mode === 'direct') {
      const lc = lineCost(grid, mix.cost, from, to);
      const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const blocked = lc === Infinity;
      // ligne droite bloquée (eau, bâtiment…) : estimation grossière
      const est = blocked ? len * 2 : lc;
      return { pts: [from, to], lengthM: len, minutes: (est * settings.pace) / 1000, blocked };
    }
    const r = routeAStar(grid, c.cost, c.min, from, to);
    // le temps est toujours estimé avec les coûts "réels" (mixte)
    let real = 0;
    for (let k = 1; k < r.pts.length; k++) {
      const v = lineCost(grid, mix.cost, r.pts[k - 1], r.pts[k]);
      real += isFinite(v) ? v : Math.hypot(r.pts[k][0] - r.pts[k - 1][0], r.pts[k][1] - r.pts[k - 1][1]) * 3;
    }
    return { pts: r.pts, lengthM: r.lengthM, minutes: (real * settings.pace) / 1000 };
  },

  // Matrice des temps (minutes, temps de poste inclus à l'arrivée sur une balise)
  matrix({ points, isControl, settings, mode }, progress) {
    if (!grid) throw new Error('Zone non chargée');
    const c = costsFor(mode || 'mixte', settings);
    const n = points.length;
    const T = [];
    for (let i = 0; i < n; i++) {
      const d = costsFrom(coarse, c.ccost, points[i], points);
      T.push(d.map((v, j) => (i === j ? 0 : (v * settings.pace) / 1000 + (isControl[j] ? settings.controlTime : 0))));
      progress((i + 1) / n);
    }
    return T;
  },

  optimize({ T, scores, start, finish, budget, visited, iterations }) {
    return optimize(T, scores, start, finish, budget, { visited: new Set(visited || []), iterations: iterations || 3000 });
  },
};

self.onmessage = async (e) => {
  const { id, type, payload } = e.data;
  try {
    const result = await handlers[type](payload, (p) => self.postMessage({ id, progress: p }));
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: err.message || String(err) });
  }
};
