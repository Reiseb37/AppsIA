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
  const { labels, comps } = components(closed, w, h, raw);
  const minArea = (25 * 25) / (mPerPx * mPerPx); // < 25 m × 25 m : bruit / texte
  for (const c of comps) {
    const bw = (c.bbox[2] - c.bbox[0] + 1) * mPerPx, bh = (c.bbox[3] - c.bbox[1] + 1) * mPerPx;
    // épaisseur moyenne ≈ surface / longueur (longueur ≈ diagonale de la boîte)
    const thickM = (c.area * mPerPx * mPerPx) / Math.max(1, Math.hypot(bw, bh));
    c.sizeM = Math.round(Math.hypot(bw, bh));
    c.thickM = Math.round(thickM);
    if (c.area < minArea) c.type = F_OFF;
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
  for (const m of manual) {
    const cls = m.type === F_ZONE ? C.FORBIDDEN : m.type === F_ROUTE ? C.FORBIDDEN_ROUTE : null;
    if (cls == null || m.xy.length < 2) continue;
    if (m.kind === 'poly' && m.xy.length >= 3) fillPolygon(g, [m.xy], cls);
    else drawLine(g, m.xy, cls, m.type === F_ZONE ? 6 : 8);
  }
}
