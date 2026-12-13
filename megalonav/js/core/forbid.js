// Détection des interdictions imprimées en violet sur la photo de la carte de course
// (zones hachurées, traits infranchissables, routes interdites) et application à la grille.
import { C } from './costs.js';
import { fillPolygon, drawLine } from './raster.js';
import { applyH } from './homography.js';

export const F_OFF = 0, F_ZONE = 1, F_ROUTE = 2;

function rgbToHsv(r, g, b) {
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
  for (const c of comps) {
    const bw = (c.bbox[2] - c.bbox[0] + 1) * mPerPx, bh = (c.bbox[3] - c.bbox[1] + 1) * mPerPx;
    // épaisseur moyenne ≈ surface / longueur (longueur ≈ diagonale de la boîte)
    const thickM = (c.area * mPerPx * mPerPx) / Math.max(1, Math.hypot(bw, bh));
    c.sizeM = Math.round(Math.hypot(bw, bh));
    c.thickM = Math.round(thickM);
    if (c.hatch > 0.3) c.type = F_ZONE;
    else if (c.area < minArea) c.type = F_OFF;
    else if (thickM < 35) c.type = F_ROUTE;
    else c.type = F_ZONE;
    c.auto = c.type;
  }
  return { labels, raw1, comps };
}

/**
 * Applique les interdictions à une grille (modifie g.cls).
 * auto : {labels, raw1, w, h, scale (px analyse par px photo), types: Uint8Array(id→type)} ou null
 * Hinv : local XY -> px photo ; manual : [{type, kind:'poly'|'line', xy:[[x,y]...]}]
 */
export function applyForbidden(g, auto, Hinv, manual = []) {
  const before = g.cls.slice();
  if (auto && Hinv) {
    const { labels, raw1, w, h, scale, types } = auto;
    // taille d'une cellule en px d'analyse (pour ne pas rater les traits fins)
    const cx = g.x0 + (g.W / 2) * g.cell, cy = g.y0 + (g.H / 2) * g.cell;
    const p0 = applyH(Hinv, [cx, cy]), p1 = applyH(Hinv, [cx + g.cell, cy]);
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
        const p = applyH(Hinv, [x, y]);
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
