// Détection des interdictions imprimées en violet sur la photo de la carte de course
// (zones hachurées, traits infranchissables, routes interdites) et application à la grille.
import { C } from './costs.js';
import { fillPolygon, drawLine } from './raster.js';
import { applyH, invWarp } from './homography.js';

export const F_OFF = 0, F_ZONE = 1, F_ROUTE = 2, F_PATH = 3;

export function rgbToHsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, mx === 0 ? 0 : d / mx, mx / 255];
}

// Masque des pixels violets/magenta (surimpression de course).
export function magentaMask(rgba, w, h) {
  const m = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const [hu, s, v] = rgbToHsv(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2]);
    if (hu >= 265 && hu <= 345 && s >= 0.28 && v >= 0.3) m[i] = 1;
  }
  return m;
}

// Encre violette relative au fond local (« transmittance ») : l'encre violette absorbe le vert,
// même imprimée sur du vert ou du jaune où sa teinte ne ressort plus. Le noir et le brun ne réagissent pas.
export function purpleInkMask(rgba, w, h, mPerPx = 3, thr = 0.08) {
  const N = w * h, r = Math.max(2, Math.round(12 / mPerPx));
  const ch = [0, 1, 2].map((c) => { const a = new Float32Array(N); for (let i = 0; i < N; i++) a[i] = rgba[4 * i + c] + 1; return a; });
  const bg = ch.map((a) => boxMean(maxFilter(a, w, h, r), w, h, r));
  const m = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const tr = Math.min(1.2, ch[0][i] / bg[0][i]), tg = Math.min(1.2, ch[1][i] / bg[1][i]), tb = Math.min(1.2, ch[2][i] / bg[2][i]);
    if (Math.min(tr, tb) - tg > thr && tg < 0.9) m[i] = 1;
  }
  return m;
}

// Dilatation carrée de rayon r (deux passes séparables).
export function dilate(mask, w, h, r) {
  if (r <= 0) return mask.slice();
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let run = -1;
    for (let x = 0; x < w; x++) if (mask[y * w + x]) run = x;
      else if (run >= 0 && x - run <= r) tmp[y * w + x] = 1;
    run = -1;
    for (let x = w - 1; x >= 0; x--) {
      if (mask[y * w + x]) { run = x; tmp[y * w + x] = 1; } else if (run >= 0 && run - x <= r) tmp[y * w + x] = 1;
    }
  }
  for (let x = 0; x < w; x++) {
    let run = -1;
    for (let y = 0; y < h; y++) if (tmp[y * w + x]) { run = y; out[y * w + x] = 1; } else if (run >= 0 && y - run <= r) out[y * w + x] = 1;
    run = -1;
    for (let y = h - 1; y >= 0; y--) if (tmp[y * w + x]) run = y; else if (run >= 0 && run - y <= r) out[y * w + x] = 1;
  }
  return out;
}

// Composantes connexes (4-connexité). Renvoie {labels:Uint16Array, comps:[{id, area, bbox, cx, cy, raw}]}.
export function components(mask, w, h, raw) {
  const labels = new Uint16Array(w * h);
  const comps = [];
  const stack = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || labels[i]) continue;
    if (comps.length >= 65534) break;
    const id = comps.length + 1;
    let sp = 0, area = 0, rawN = 0, sx = 0, sy = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack[sp++] = i;
    labels[i] = id;
    while (sp) {
      const j = stack[--sp];
      const x = j % w, y = (j / w) | 0;
      area++; sx += x; sy += y;
      if (raw && raw[j]) rawN++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && mask[j - 1] && !labels[j - 1]) { labels[j - 1] = id; stack[sp++] = j - 1; }
      if (x < w - 1 && mask[j + 1] && !labels[j + 1]) { labels[j + 1] = id; stack[sp++] = j + 1; }
      if (y > 0 && mask[j - w] && !labels[j - w]) { labels[j - w] = id; stack[sp++] = j - w; }
      if (y < h - 1 && mask[j + w] && !labels[j + w]) { labels[j + w] = id; stack[sp++] = j + w; }
    }
    comps.push({ id, area, raw: rawN, cx: sx / area, cy: sy / area, bbox: [x0, y0, x1, y1] });
  }
  return { labels, comps };
}

/**
 * Détection complète.
 * @param rgba,w,h image d'analyse (photo réduite)
 * @param opts {mPerPx, exclude:[{x,y,rM}] (px d'analyse, rayon en m), dil}
 * Renvoie {labels, raw1, comps:[{id, type, ...}]}
 */
export function detectForbidden(rgba, w, h, opts = {}) {
  const mPerPx = opts.mPerPx || 3;
  const raw = magentaMask(rgba, w, h);
  // on efface la surimpression de course connue (cercles, numéros, triangle)
  for (const e of opts.exclude || []) {
    const r = e.rM / mPerPx;
    const xa = Math.max(0, Math.floor(e.x - r)), xb = Math.min(w - 1, Math.ceil(e.x + r));
    const ya = Math.max(0, Math.floor(e.y - r)), yb = Math.min(h - 1, Math.ceil(e.y + r));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) if ((x - e.x) ** 2 + (y - e.y) ** 2 <= r * r) raw[y * w + x] = 0;
  }
  // hachures : on ferme les trous (≈ 8 m) pour obtenir des surfaces pleines
  const dil = opts.dil ?? Math.max(2, Math.round(8 / mPerPx));
  const closed = dilate(raw, w, h, dil);
  const raw1 = dilate(raw, w, h, 1);
  // zones quadrillées (violet sur fond coloré = brun / gris foncé)
  let hz = null;
  if (opts.hatch !== false) {
    hz = hatchZones(rgba, w, h, mPerPx, opts.hatchThr ?? 0.8);
    for (let i = 0; i < w * h; i++) if (hz[i]) closed[i] = 1;
  }
  const { labels, comps } = components(closed, w, h, raw);
  if (hz) {
    const cnt = new Float64Array(comps.length + 1);
    for (let i = 0; i < w * h; i++) if (hz[i] && labels[i]) cnt[labels[i]]++;
    for (const c of comps) c.hatch = cnt[c.id] / c.area;
  }
  const minArea = (25 * 25) / (mPerPx * mPerPx); // < 25 m × 25 m : bruit / texte
  // bord de la photo (table, pliure, bord du papier) : jamais d'interdit
  const bm = opts.border ?? 0.025;
  const bx = w * bm, by = h * bm;
  const atBorder = (c) => c.bbox[0] < bx || c.bbox[1] < by || c.bbox[2] > w - 1 - bx || c.bbox[3] > h - 1 - by;
  for (const c of comps) {
    const bw = (c.bbox[2] - c.bbox[0] + 1) * mPerPx, bh = (c.bbox[3] - c.bbox[1] + 1) * mPerPx;
    // épaisseur moyenne ≈ surface / longueur (longueur ≈ diagonale de la boîte)
    const thickM = (c.area * mPerPx * mPerPx) / Math.max(1, Math.hypot(bw, bh));
    c.sizeM = Math.round(Math.hypot(bw, bh));
    c.thickM = Math.round(thickM);
    c.border = atBorder(c);
    // zones : uniquement le quadrillage (2 familles de traits croisés) ; le violet seul (textes, cercles,
    // numéros, titre, légende) est ignoré sauf s'il forme un long trait fin (voie interdite)
    if (c.border) c.type = F_OFF;
    else if (c.hatch > 0.3) c.type = F_ZONE;
    else if (c.area < minArea) c.type = F_OFF;
    else if (thickM < 35 && c.sizeM >= 250) c.type = F_ROUTE;
    else c.type = F_OFF;
    c.auto = c.type;
  }
  if (opts.chain !== false) chainRoutes(labels, raw1, comps, w, h, mPerPx);
  return { labels, raw1, comps };
}

/**
 * Voies interdites ×××× : une suite de petites croix violettes alignées.
 * On cherche les alignements (transformée de Hough sur les points des petits éléments violets fins),
 * puis on trace un trait continu de la première à la dernière croix pour que l'itinéraire ne puisse pas
 * « suivre » la voie en passant entre les croix.
 */
export function chainRoutes(labels, raw1, comps, w, h, mPerPx, o = {}) {
  const byId = new Map(comps.map((c) => [c.id, c]));
  const cand = new Set();
  for (const c of comps) {
    if (c.border || c.hatch > 0.3) continue;
    if (c.type === F_ROUTE || (c.sizeM >= (o.minSize ?? 15) && c.sizeM <= 170 && c.thickM < 50)) cand.add(c.id);
  }
  if (!cand.size) return [];
  // points échantillonnés tous les ~8 m
  const step = Math.max(1, Math.round((o.stepM ?? 8) / mPerPx));
  const pts = [];
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const id = labels[y * w + x];
    if (id && cand.has(id) && raw1[y * w + x]) pts.push([x, y, id]);
  }
  if (pts.length < 6 || pts.length > 60000) return [];
  const NT = 180, dr = Math.max(1, 6 / mPerPx), rmax = Math.hypot(w, h);
  const NR = Math.ceil((2 * rmax) / dr) + 1;
  const cs = new Float64Array(NT), sn = new Float64Array(NT);
  for (let t = 0; t < NT; t++) { cs[t] = Math.cos((t * Math.PI) / NT); sn[t] = Math.sin((t * Math.PI) / NT); }
  const used = new Uint8Array(pts.length);
  const gapPx = 110 / mPerPx, minLenPx = 350 / mPerPx;
  const runs = [];
  for (let iter = 0; iter < (o.iters ?? 40); iter++) {
    const acc = new Uint16Array(NT * NR);
    for (let i = 0; i < pts.length; i++) {
      if (used[i]) continue;
      const [x, y] = pts[i];
      for (let t = 0; t < NT; t++) acc[t * NR + Math.round((x * cs[t] + y * sn[t] + rmax) / dr)]++;
    }
    let best = 0, bi = -1;
    for (let k = 0; k < acc.length; k++) if (acc[k] > best) { best = acc[k]; bi = k; }
    if (best < 12) break;
    const t = Math.floor(bi / NR), rho = (bi % NR) * dr - rmax;
    // points proches de la droite, triés le long de la droite
    const on = [];
    for (let i = 0; i < pts.length; i++) {
      if (used[i]) continue;
      const [x, y] = pts[i];
      if (Math.abs(x * cs[t] + y * sn[t] - rho) <= 1.5 * dr) on.push([-x * sn[t] + y * cs[t], i]);
    }
    on.sort((a, b) => a[0] - b[0]);
    let found = false;
    for (let a = 0; a < on.length; ) {
      let b = a;
      while (b + 1 < on.length && on[b + 1][0] - on[b][0] <= gapPx) b++;
      const len = on[b][0] - on[a][0];
      const ids = new Set();
      for (let k = a; k <= b; k++) ids.add(pts[on[k][1]][2]);
      // au moins 5 éléments distincts (croix) ou un long trait, sur au moins 350 m
      if (len >= minLenPx && ids.size >= 5) {
        // taux de couverture le long de la droite (par tranches de 10 m)
        const nb = Math.max(1, Math.ceil((len * mPerPx) / 10));
        const hit = new Uint8Array(nb);
        for (let k = a; k <= b; k++) hit[Math.min(nb - 1, Math.floor(((on[k][0] - on[a][0]) * mPerPx) / 10))] = 1;
        let cov = 0;
        for (const v of hit) cov += v;
        // forme des éléments : une croix est aussi large que longue, un mot est allongé le long de la ligne
        const ux = Math.abs(cs[t]), uy = Math.abs(sn[t]);
        const ratios = [];
        for (const id of ids) {
          const c = byId.get(id);
          if (!c || c.type === F_ROUTE) continue;
          const bw = c.bbox[2] - c.bbox[0] + 1, bh = c.bbox[3] - c.bbox[1] + 1;
          // direction de la droite = (-sn, cs) ; la normale = (cs, sn)
          const along = bw * uy + bh * ux, across = bw * ux + bh * uy;
          ratios.push(along / Math.max(1, across));
        }
        ratios.sort((x, y) => x - y);
        const shape = ratios.length ? ratios[ratios.length >> 1] : 1;
        // extrémités projetées sur la droite trouvée
        const at = (u) => [rho * cs[t] - u * sn[t], rho * sn[t] + u * cs[t]];
        if (shape <= 1.6 && cov / nb >= 0.28) runs.push({ a: at(on[a][0]), b: at(on[b][0]), ids: [...ids], cov: cov / nb, n: ids.size, lenM: Math.round(len * mPerPx), shape });
        found = true;
      }
      for (let k = a; k <= b; k++) used[on[k][1]] = 1;
      a = b + 1;
    }
    if (!found && best < (o.stopBest ?? 20)) break;
  }
  // doublons (même voie trouvée deux fois) et blocs de texte (lignes parallèles espacées de 30 à 100 m)
  const geom = (r) => {
    const dx = r.b[0] - r.a[0], dy = r.b[1] - r.a[1], L = Math.hypot(dx, dy) || 1;
    return { ux: dx / L, uy: dy / L, L };
  };
  for (const r of runs) Object.assign(r, geom(r));
  runs.sort((p, q) => q.L - p.L);
  for (let i = 0; i < runs.length; i++) {
    const A = runs[i];
    if (A.dup) continue;
    for (let j = i + 1; j < runs.length; j++) {
      const B = runs[j];
      if (B.dup) continue;
      if (Math.abs(A.ux * B.uy - A.uy * B.ux) > 0.1) continue; // pas parallèles (> ~6°)
      const proj = (p) => (p[0] - A.a[0]) * A.ux + (p[1] - A.a[1]) * A.uy;
      const t0 = Math.min(proj(B.a), proj(B.b)), t1 = Math.max(proj(B.a), proj(B.b));
      const ov = Math.min(A.L, t1) - Math.max(0, t0);
      if (ov < 0.5 * Math.min(A.L, B.L)) continue;
      const mx = (B.a[0] + B.b[0]) / 2, my = (B.a[1] + B.b[1]) / 2;
      const d = Math.abs((mx - A.a[0]) * A.uy - (my - A.a[1]) * A.ux) * mPerPx;
      if (d < 30) { B.dup = true; A.ids = [...new Set([...A.ids, ...B.ids])]; }
      else if (d <= 100) { A.text = B.text = true; }
    }
  }
  const kept = runs.filter((r) => !r.dup && !r.text);
  runs.length = 0;
  runs.push(...kept);
  // tracé des voies trouvées : un nouvel élément « route » continu
  for (const r of runs) {
    const id = comps.length + 1;
    if (id >= 65535) break;
    const n = Math.ceil(Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]));
    for (let k = 0; k <= n; k++) {
      const x = Math.round(r.a[0] + ((r.b[0] - r.a[0]) * k) / n), y = Math.round(r.a[1] + ((r.b[1] - r.a[1]) * k) / n);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        const old = byId.get(labels[j]);
        if (!old || old.type !== F_ZONE) labels[j] = id;
        raw1[j] = 1;
      }
    }
    for (const cid of r.ids) { const c = byId.get(cid); if (c && c.type === F_OFF) c.type = c.auto = F_ROUTE; }
    const lenM = Math.round(n * mPerPx);
    comps.push({ id, area: n, raw: n, cx: (r.a[0] + r.b[0]) / 2, cy: (r.a[1] + r.b[1]) / 2, bbox: [Math.min(r.a[0], r.b[0]), Math.min(r.a[1], r.b[1]), Math.max(r.a[0], r.b[0]), Math.max(r.a[1], r.b[1])], sizeM: lenM, thickM: 3, type: F_ROUTE, auto: F_ROUTE, chain: true });
  }
  return runs;
}

/**
 * Une voie interdite (ISOM 711) est toujours dessinée PAR-DESSUS une route ou un chemin : on vérifie qu'un trait
 * sombre continu (route noire/brune, chemin) court sous l'alignement de croix. Élimine textes, légende, hachures.
 * Renvoie la part (0..1) de l'alignement posée sur un trait.
 */
export function onTrackScore(rgba, w, h, run, mPerPx) {
  const lum = (x, y) => {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= w || y >= h) return 255;
    const i = 4 * (y * w + x);
    return 0.3 * rgba[i] + 0.59 * rgba[i + 1] + 0.11 * rgba[i + 2];
  };
  const dx = run.b[0] - run.a[0], dy = run.b[1] - run.a[1], L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
  const side = 12 / mPerPx, near = Math.max(1, Math.round(2 / mPerPx));
  let n = 0, ok = 0;
  for (let t = 0; t <= L; t += Math.max(1, 3 / mPerPx)) {
    const x = run.a[0] + ux * t, y = run.a[1] + uy * t;
    let c = 255;
    for (let k = -near; k <= near; k++) c = Math.min(c, lum(x + nx * k, y + ny * k));
    const sd = Math.max(lum(x + nx * side, y + ny * side), lum(x - nx * side, y - ny * side));
    n++;
    if (c < sd - 30) ok++;
  }
  return n ? ok / n : 0;
}

/** Ajoute des voies interdites (segments a→b en px d'analyse) comme éléments « route » continus. */
export function addRouteRuns(labels, raw1, comps, w, h, runs, mPerPx) {
  const byId = new Map(comps.map((c) => [c.id, c]));
  let added = 0;
  for (const r of runs) {
    const id = comps.length + 1;
    if (id >= 65535) break;
    const n = Math.ceil(Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]));
    if (!n) continue;
    for (let k = 0; k <= n; k++) {
      const x = Math.round(r.a[0] + ((r.b[0] - r.a[0]) * k) / n), y = Math.round(r.a[1] + ((r.b[1] - r.a[1]) * k) / n);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        const old = byId.get(labels[j]);
        if (!old || old.type !== F_ZONE) labels[j] = id;
        raw1[j] = 1;
      }
    }
    const lenM = Math.round(n * mPerPx);
    comps.push({ id, area: n, raw: n, cx: (r.a[0] + r.b[0]) / 2, cy: (r.a[1] + r.b[1]) / 2, bbox: [Math.min(r.a[0], r.b[0]), Math.min(r.a[1], r.b[1]), Math.max(r.a[0], r.b[0]), Math.max(r.a[1], r.b[1])], sizeM: lenM, thickM: 3, type: F_ROUTE, auto: F_ROUTE, chain: true, cross: true });
    added++;
  }
  return added;
}

/**
 * Deuxième passe, plus fine, dédiée aux croix ×××× des voies interdites : image plus grande, encre violette lue
 * même sur fond vert ou jaune, petites croix acceptées, puis contrôle « posée sur une route ou un chemin ».
 * Renvoie des segments en px de cette image : [{a, b, lenM, n, onTrack}].
 */
export function crossRuns(rgba, w, h, mPerPx, opts = {}) {
  const ink = purpleInkMask(rgba, w, h, mPerPx, opts.inkThr ?? 0.06);
  const mg = magentaMask(rgba, w, h);
  for (let i = 0; i < w * h; i++) if (mg[i]) ink[i] = 1;
  for (const e of opts.exclude || []) {
    const r = e.rM / mPerPx;
    for (let y = Math.max(0, Math.floor(e.y - r)); y <= Math.min(h - 1, Math.ceil(e.y + r)); y++)
      for (let x = Math.max(0, Math.floor(e.x - r)); x <= Math.min(w - 1, Math.ceil(e.x + r)); x++)
        if ((x - e.x) ** 2 + (y - e.y) ** 2 <= r * r) ink[y * w + x] = 0;
  }
  const raw1 = dilate(ink, w, h, 1);
  const { labels, comps } = components(raw1, w, h, ink);
  const bx = w * 0.025, by = h * 0.025;
  for (const c of comps) {
    const bw = (c.bbox[2] - c.bbox[0] + 1) * mPerPx, bh = (c.bbox[3] - c.bbox[1] + 1) * mPerPx;
    c.sizeM = Math.round(Math.hypot(bw, bh));
    c.thickM = Math.round((c.area * mPerPx * mPerPx) / Math.max(1, Math.hypot(bw, bh)));
    c.border = c.bbox[0] < bx || c.bbox[1] < by || c.bbox[2] > w - 1 - bx || c.bbox[3] > h - 1 - by;
    c.type = c.auto = F_OFF; c.hatch = 0;
    // une croix fait ~10 à 25 m : les grands éléments (textes, cercles, quadrillage) ne sont pas des croix
    if (c.sizeM > 45) c.border = true;
  }
  const runs = chainRoutes(labels, raw1, comps, w, h, mPerPx, { minSize: 7, stepM: 4, iters: 80, stopBest: 12 });
  // densité d'encre de part et d'autre : des croix sur une route sont isolées ; dans un quadrillage
  // ou un texte, il y a de l'encre partout autour
  // profil d'encre en travers de l'alignement : une croix déborde de ±4-8 m de part et d'autre de l'axe,
  // un simple trait (ligne du nord magnétique) non ; un bord de quadrillage a de l'encre d'un seul côté
  const profile = (r) => {
    const dx = r.b[0] - r.a[0], dy = r.b[1] - r.a[1], L = Math.hypot(dx, dy) || 1;
    const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
    const b = { core: 0, coreN: 0, arm: 0, armN: 0, s1: 0, s1N: 0, s2: 0, s2N: 0 };
    const st = Math.max(0.5, 1 / mPerPx);
    for (let t = 0; t <= L; t += st) for (let o = -40 / mPerPx; o <= 40 / mPerPx; o += st) {
      const x = Math.round(r.a[0] + ux * t + nx * o), y = Math.round(r.a[1] + uy * t + ny * o);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const v = ink[y * w + x], ao = Math.abs(o) * mPerPx;
      if (ao <= 2) { b.core += v; b.coreN++; } else if (ao >= 3.5 && ao <= 8) { b.arm += v; b.armN++; } else if (ao >= 15) { if (o < 0) { b.s1 += v; b.s1N++; } else { b.s2 += v; b.s2N++; } }
    }
    const axis = (b.core + b.arm) / Math.max(1, b.coreN + b.armN);
    return {
      side: axis ? Math.max(b.s1 / Math.max(1, b.s1N), b.s2 / Math.max(1, b.s2N)) / axis : 9,
      arms: b.core ? (b.arm / Math.max(1, b.armN)) / (b.core / Math.max(1, b.coreN)) : 0,
    };
  };
  const out = [];
  for (const r of runs) {
    r.onTrack = onTrackScore(rgba, w, h, r, mPerPx);
    Object.assign(r, profile(r));
    if (r.onTrack >= (opts.minTrack ?? 0.5) && r.side <= (opts.maxSide ?? 0.25) && r.arms >= (opts.minArms ?? 0.25)) out.push({ a: r.a, b: r.b, lenM: r.lenM, n: r.n, onTrack: r.onTrack, side: r.side, arms: r.arms });
  }
  if (opts.debug) opts.debug.push(...runs);
  return out;
}

/**
 * Applique les interdictions à une grille (modifie g.cls).
 * auto : {labels, raw1, w, h, scale (px analyse par px photo), types: Uint8Array(id→type)} ou null
 * Hinv : local XY -> px photo ; manual : [{type, kind:'poly'|'line', xy:[[x,y]...]}]
 */
// Végétation verte de la carte de course : 0 rien, 1 clair (lent), 2 moyen (difficile), 3 foncé (très dense).
// Le vert ISOM a nettement plus de vert que de rouge et de bleu ; l'olive (zones bâties) et le jaune non.
// Moyenne sur ~25 m pour fondre les rayures (sous-bois) dans une densité.
export function vegLevels(rgba, w, h, mPerPx = 3) {
  const N = w * h, g = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const R = rgba[4 * i], G = rgba[4 * i + 1], B = rgba[4 * i + 2];
    g[i] = Math.max(0, Math.min(80, G - Math.max(R, B)));
  }
  const gb = boxMean(g, w, h, Math.max(2, Math.round(12 / mPerPx)));
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++) out[i] = gb[i] >= 20 ? 3 : gb[i] >= 11 ? 2 : gb[i] >= 6 ? 1 : 0;
  return out;
}
const VEG_OK = new Set([C.UNKNOWN, C.FOREST, C.SCRUB, C.MEADOW, C.FARMLAND, C.VINEYARD, C.PARK]);
const VEG_CLS = [0, C.VEG_SLOW, C.VEG_DIFF, C.VEG_FIGHT];

// Petits chemins lus sur la photo : posés comme « sentier » seulement sur du terrain ordinaire
// (jamais sur une clôture, une rivière, de l'eau, un bâtiment ni une route déjà connue).
const PATH_OK = new Set([C.UNKNOWN, C.FOREST, C.SCRUB, C.MEADOW, C.FARMLAND, C.VINEYARD, C.PARK, C.BUILT]);
function applyPaths(g, paths) {
  if (!paths.length) return;
  const mark = { ...g, cls: new Uint8Array(g.cls.length) };
  for (const m of paths) if (m.xy.length >= 2) drawLine(mark, m.xy, 1, 3);
  for (let i = 0; i < g.cls.length; i++) if (mark.cls[i] && PATH_OK.has(g.cls[i])) g.cls[i] = C.PATH;
}

export function applyForbidden(g, auto, Hinv, manual = [], W = null) {
  applyPaths(g, manual.filter((m) => m.type === F_PATH));
  manual = manual.filter((m) => m.type !== F_PATH);
  const before = g.cls.slice();
  if (auto && Hinv && auto.veg) {
    const { veg, w, h, scale } = auto;
    for (let r = 0; r < g.H; r++) {
      const y = g.y0 + (r + 0.5) * g.cell;
      for (let c = 0; c < g.W; c++) {
        const k0 = r * g.W + c;
        if (!VEG_OK.has(g.cls[k0])) continue;
        const p = invWarp(Hinv, W, [g.x0 + (c + 0.5) * g.cell, y]);
        const px = Math.round(p[0] * scale), py = Math.round(p[1] * scale);
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        const v = veg[py * w + px];
        if (v) g.cls[k0] = VEG_CLS[v];
      }
    }
  }
  if (auto && Hinv) {
    const { labels, raw1, w, h, scale, types } = auto;
    // taille d'une cellule en px d'analyse (pour ne pas rater les traits fins)
    const cx = g.x0 + (g.W / 2) * g.cell, cy = g.y0 + (g.H / 2) * g.cell;
    const p0 = invWarp(Hinv, W, [cx, cy]), p1 = invWarp(Hinv, W, [cx + g.cell, cy]);
    const half = Math.max(0, Math.ceil((Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) * scale) / 2));
    const hitRaw = (px, py) => {
      for (let dy = -half; dy <= half; dy++) {
        const yy = py + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -half; dx <= half; dx++) {
          const xx = px + dx;
          if (xx >= 0 && xx < w && raw1[yy * w + xx]) return true;
        }
      }
      return false;
    };
    for (let r = 0; r < g.H; r++) {
      const y = g.y0 + (r + 0.5) * g.cell;
      for (let c = 0; c < g.W; c++) {
        const x = g.x0 + (c + 0.5) * g.cell;
        const p = invWarp(Hinv, W, [x, y]);
        const px = Math.round(p[0] * scale), py = Math.round(p[1] * scale);
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        const k = py * w + px;
        const id = labels[k];
        if (!id) continue;
        const t = types[id];
        if (t === F_ZONE) g.cls[r * g.W + c] = C.FORBIDDEN;
        else if (t === F_ROUTE && hitRaw(px, py)) g.cls[r * g.W + c] = C.FORBIDDEN_ROUTE;
      }
    }
  }
  const passes = manual.filter((m) => m.kind === 'pass');
  for (const m of manual) {
    if (m.kind === 'pass') continue;
    const cls = m.type === F_ZONE ? C.FORBIDDEN : m.type === F_ROUTE ? C.FORBIDDEN_ROUTE : null;
    if (cls == null || m.xy.length < 2) continue;
    if (m.kind === 'poly' && m.xy.length >= 3) fillPolygon(g, [m.xy], cls);
    else drawLine(g, m.xy, cls, m.type === F_ZONE ? 6 : 8);
  }
  // passages conseillés )( : on rétablit le terrain d'origine sur ~20 m autour du point
  for (const p of passes) {
    const R = 20, [x, y] = p.xy[0];
    const c0 = Math.floor((x - R - g.x0) / g.cell), c1 = Math.floor((x + R - g.x0) / g.cell);
    const r0 = Math.floor((y - R - g.y0) / g.cell), r1 = Math.floor((y + R - g.y0) / g.cell);
    for (let r = Math.max(0, r0); r <= Math.min(g.H - 1, r1); r++)
      for (let c = Math.max(0, c0); c <= Math.min(g.W - 1, c1); c++) {
        const cx = g.x0 + (c + 0.5) * g.cell, cy = g.y0 + (r + 0.5) * g.cell;
        if ((cx - x) ** 2 + (cy - y) ** 2 <= R * R) g.cls[r * g.W + c] = before[r * g.W + c];
      }
  }
}

// ------------------------------------------------------------------ quadrillage
// Les zones interdites sont un quadrillage (deux familles de traits perpendiculaires).
// Imprimé en violet sur du jaune ou du vert, il devient brun ou gris foncé : la couleur ne
// suffit pas, on cherche donc la texture "deux directions perpendiculaires à la fois".

function boxMean(src, w, h, r) {
  // moyenne sur une fenêtre (2r+1)² via image intégrale
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      out[y * w + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

function maxFilter(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) if (src[y * w + k] > m) m = src[y * w + k];
      tmp[y * w + x] = m;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) if (tmp[k * w + x] > m) m = tmp[k * w + x];
      out[y * w + x] = m;
    }
  return out;
}

/**
 * Masque des zones quadrillées.
 * @param mPerPx mètres par pixel d'analyse ; thr seuil (0..255)
 * Renvoie {mask, score}
 */
export function hatchMask(rgba, w, h, mPerPx = 3, thr = 9) {
  const N = w * h;
  const Lum = new Float32Array(N);
  for (let i = 0; i < N; i++) Lum[i] = 0.3 * rgba[4 * i] + 0.59 * rgba[4 * i + 1] + 0.11 * rgba[4 * i + 2];
  // encre = plus sombre que le fond local
  const rb = Math.max(2, Math.round(12 / mPerPx));
  const bg = maxFilter(Lum, w, h, rb);
  const D = new Float32Array(N);
  for (let i = 0; i < N; i++) D[i] = Math.max(0, bg[i] - Lum[i]);
  // réponse de trait dans 8 directions (segment de ~40 m)
  const half = Math.max(4, Math.round(20 / mPerPx));
  const ND = 8;
  const R = [];
  for (let d = 0; d < ND; d++) {
    const th = (d * Math.PI) / ND;
    const offs = [];
    for (let k = -half; k <= half; k++) offs.push([Math.round(k * Math.cos(th)), Math.round(k * Math.sin(th))]);
    const out = new Float32Array(N);
    for (let y = half; y < h - half; y++)
      for (let x = half; x < w - half; x++) {
        let s = 0;
        for (const [dx, dy] of offs) s += D[(y + dy) * w + x + dx];
        out[y * w + x] = s / offs.length;
      }
    R.push(out);
  }
  // contraste de trait (au-dessus de la moyenne des directions), puis moyenne locale (~60 m)
  const C = R.map(() => new Float32Array(N));
  for (let i = 0; i < N; i++) {
    let m = 0;
    for (let d = 0; d < ND; d++) m += R[d][i];
    m /= ND;
    for (let d = 0; d < ND; d++) C[d][i] = Math.max(0, R[d][i] - m);
  }
  const ra = Math.max(4, Math.round(30 / mPerPx));
  const A = C.map((r) => boxMean(r, w, h, ra));
  const score = new Float32Array(N);
  const mask = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    let best = -1e9;
    for (let d = 0; d < ND / 2; d++) {
      // deux familles perpendiculaires (±1 cran de tolérance), comparées aux directions intermédiaires
      const a1 = Math.max(A[d][i], A[(d + 1) % ND][i]);
      const b1 = Math.max(A[(d + ND / 2) % ND][i], A[(d + ND / 2 + 1) % ND][i]);
      const mid = Math.max(A[(d + 2) % ND][i], A[(d + 6) % ND][i], A[(d + 3) % ND][i], A[(d + 7) % ND][i]);
      const s1 = Math.min(a1, b1) - mid;
      if (s1 > best) best = s1;
    }
    score[i] = best;
    if (best > thr) mask[i] = 1;
  }
  return { mask, score };
}

// Quadrillage nettoyé : ouverture (supprime les traits fins et bords), petite fermeture,
// puis on garde les surfaces d'au moins ~70 × 70 m.
export function hatchZones(rgba, w, h, mPerPx, thr = 0.8) {
  const { mask } = hatchMask(rgba, w, h, mPerPx, thr);
  const r = Math.max(2, Math.round(12 / mPerPx));
  const er = dilate(mask.map((v) => 1 - v), w, h, r).map((v) => 1 - v);
  const op = dilate(er, w, h, r);
  const cl = dilate(dilate(op, w, h, 2).map((v) => 1 - v), w, h, 2).map((v) => 1 - v);
  // fermeture : dilate puis érode
  const { labels, comps } = components(cl, w, h);
  const minA = (70 * 70) / (mPerPx * mPerPx);
  const keep = new Uint8Array(comps.length + 1);
  for (const c of comps) if (c.area >= minA) keep[c.id] = 1;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = keep[labels[i]];
  return out;
}
