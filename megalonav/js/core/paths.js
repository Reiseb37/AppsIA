// Petits chemins imprimés en tirets noirs sur la carte de course (ISOM 505/506/507, sentier et petit sentier),
// souvent absents d'OpenStreetMap. À 1/10 000 : trait ≈ 3-4 m, tirets ≈ 10-30 m, intervalles ≈ 3-8 m.
// On lit les tirets noirs fins et allongés, on les relie quand ils sont alignés, et on écarte les motifs
// répétés (rayures de végétation, cultures) et tout ce qui n'est pas un alignement de plusieurs tirets.

export function blackInkMask(rgba, w, h, mPerPx) {
  const N = w * h, L = new Float32Array(N);
  for (let i = 0; i < N; i++) L[i] = 0.3 * rgba[4 * i] + 0.59 * rgba[4 * i + 1] + 0.11 * rgba[4 * i + 2];
  const r = Math.max(2, Math.round(10 / mPerPx));
  // fond local = luminance max dans la fenêtre (séparable)
  const tmp = new Float32Array(N), bg = new Float32Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0; for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) if (L[y * w + k] > m) m = L[y * w + k];
    tmp[y * w + x] = m;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0; for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) if (tmp[k * w + x] > m) m = tmp[k * w + x];
    bg[y * w + x] = m;
  }
  const m = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const R = rgba[4 * i], G = rgba[4 * i + 1], B = rgba[4 * i + 2];
    const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
    if (L[i] < 0.55 * bg[i] && L[i] < 105 && mx - mn < 45) m[i] = 1;
  }
  return m;
}

// composantes 8-connexes avec moments (pour l'orientation)
function comps8(mask, w, h) {
  const lab = new Int32Array(w * h), out = [], st = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || lab[i]) continue;
    const id = out.length + 1;
    let sp = 0, n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    st[sp++] = i; lab[i] = id;
    while (sp) {
      const j = st[--sp], x = j % w, y = (j / w) | 0;
      n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      if (n > 4000) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const k = yy * w + xx;
        if (mask[k] && !lab[k]) { lab[k] = id; st[sp++] = k; }
      }
    }
    const cx = sx / n, cy = sy / n;
    const a = sxx / n - cx * cx, b = sxy / n - cx * cy, c = syy / n - cy * cy;
    const tr = a + c, det = a * c - b * b, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const l1 = tr / 2 + disc, l2 = Math.max(0, tr / 2 - disc);
    const th = 0.5 * Math.atan2(2 * b, a - c);
    out.push({ id, n, cx, cy, len: Math.sqrt(12 * l1), wid: Math.sqrt(12 * l2) + 1, th });
  }
  return { lab, comps: out };
}

/**
 * Renvoie des polylignes (px de l'image d'analyse) de petits chemins en tirets : [[[x,y],...], ...]
 */
export function dashedPaths(rgba, w, h, mPerPx, opts = {}) {
  const ink = blackInkMask(rgba, w, h, mPerPx);
  const { comps } = comps8(ink, w, h);
  const bx = w * 0.03, by = h * 0.03;
  const dashes = comps.filter((c) => {
    if (c.cx < bx || c.cy < by || c.cx > w - bx || c.cy > h - by) return false;
    const lenM = c.len * mPerPx, widM = c.wid * mPerPx;
    return lenM >= 7 && lenM <= 40 && widM <= 6 && c.len / c.wid >= 2.5 && c.n >= 4;
  });
  // index spatial
  const cell = Math.max(8, Math.round(40 / mPerPx)), GW = Math.ceil(w / cell), grid = new Map();
  for (const d of dashes) {
    d.ux = Math.cos(d.th); d.uy = Math.sin(d.th);
    d.a = [d.cx - (d.ux * d.len) / 2, d.cy - (d.uy * d.len) / 2]; d.b = [d.cx + (d.ux * d.len) / 2, d.cy + (d.uy * d.len) / 2];
    const k = Math.floor(d.cy / cell) * GW + Math.floor(d.cx / cell);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(d);
  }
  const near = (d) => {
    const out = [], gx = Math.floor(d.cx / cell), gy = Math.floor(d.cy / cell);
    for (let y = gy - 1; y <= gy + 1; y++) for (let x = gx - 1; x <= gx + 1; x++) for (const e of grid.get(y * GW + x) || []) if (e !== d) out.push(e);
    return out;
  };
  // liens entre tirets alignés : même direction (< 15°), dans le prolongement (écart latéral < 3 m), intervalle 1-15 m
  const links = new Map(dashes.map((d) => [d, []]));
  for (const d of dashes) for (const e of near(d)) {
    if (Math.abs(d.ux * e.uy - d.uy * e.ux) > 0.26) continue;
    const vx = e.cx - d.cx, vy = e.cy - d.cy, along = vx * d.ux + vy * d.uy, lat = Math.abs(vx * d.uy - vy * d.ux) * mPerPx;
    if (lat > 3.5) continue;
    const gap = (Math.abs(along) - (d.len + e.len) / 2) * mPerPx;
    if (gap < 1 || gap > (opts.maxGap ?? 15)) continue;
    links.get(d).push(e);
  }
  // chaînes : composantes connexes du graphe des liens, gardées si ≥ 3 tirets et ≥ 50 m
  const seen = new Set(), chains = [];
  for (const d of dashes) {
    if (seen.has(d) || !links.get(d).length) continue;
    const q = [d], ch = []; seen.add(d);
    while (q.length) { const x = q.pop(); ch.push(x); for (const y of links.get(x)) if (!seen.has(y)) { seen.add(y); q.push(y); } }
    if (ch.length < (opts.minDashes ?? 3)) continue;
    // ordre le long de la direction moyenne
    const ux = ch[0].ux, uy = ch[0].uy;
    ch.sort((p, q2) => (p.cx * ux + p.cy * uy) - (q2.cx * ux + q2.cy * uy));
    const pts = ch.map((c) => [c.cx, c.cy]);
    const lenM = Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]) * mPerPx;
    if (lenM < (opts.minLen ?? 50)) continue;
    chains.push({ pts: [ch[0].a, ...pts, ch[ch.length - 1].b].map((p, i, arr) => p), dashes: ch, lenM });
  }
  // motifs répétés : des traits parallèles tout près (rayures de végétation, cultures, hachures) → on écarte.
  // Profil d'encre noire en travers du chemin : un vrai sentier est seul ; une rayure a des voisines.
  const out = [];
  for (const c of chains) {
    const A = c.pts[0], B = c.pts[c.pts.length - 1];
    const L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, ux = (B[0] - A[0]) / L, uy = (B[1] - A[1]) / L;
    const S = (o) => {
      let n = 0, v = 0;
      for (let t = 0; t <= L; t += 1) {
        const x = Math.round(A[0] + ux * t - uy * o), y = Math.round(A[1] + uy * t + ux * o);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        n++; v += ink[y * w + x] || (ink[y * w + x + 1] | 0) || (ink[(y + 1) * w + x] | 0);
      }
      return n ? v / n : 0;
    };
    let s0 = 0;
    for (let o = -2; o <= 2; o++) s0 = Math.max(s0, S(o));
    let peaks = 0;
    for (const sg of [-1, 1]) {
      let prev = 0, up = false;
      for (let om = 6; om <= 40; om += mPerPx) {
        const v = S((sg * om) / mPerPx);
        if (v > 0.3 * s0 && v >= prev) up = true;
        else if (up && v < prev) { peaks++; up = false; }
        prev = v;
      }
      if (up) peaks++;
    }
    c.par = peaks;
    if (peaks <= (opts.maxPeaks ?? 1)) out.push(c);
  }
  if (opts.debug) opts.debug.push(...chains);
  return out;
}
