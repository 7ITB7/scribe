/* Scribe geometry: pure math with no page access, so it can be tested on its own.
   Fits, perspective fix, one-tap edge finding, photo uncertainty, springback physics. */
(function (root) {
'use strict';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DEG = 180 / Math.PI;

/* ---------- lines and circles ---------- */
function lineAngle(a1, a2, b1, b2) {
  const ux = a2.x - a1.x, uy = a2.y - a1.y, vx = b2.x - b1.x, vy = b2.y - b1.y;
  const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
  if (lu < 3 || lv < 3) return null;
  const cross = ux * vy - uy * vx;
  if (Math.abs(cross) / (lu * lv) < 1e-4) return { parallel: true };
  const t = ((b1.x - a1.x) * vy - (b1.y - a1.y) * vx) / cross;
  const P = { x: a1.x + t * ux, y: a1.y + t * uy };
  const far = (p, q) => Math.hypot(p.x - P.x, p.y - P.y) >= Math.hypot(q.x - P.x, q.y - P.y) ? p : q;
  const fa = far(a1, a2), fb = far(b1, b2);
  const dax = fa.x - P.x, day = fa.y - P.y, dbx = fb.x - P.x, dby = fb.y - P.y;
  const c = (dax * dbx + day * dby) / (Math.hypot(dax, day) * Math.hypot(dbx, dby));
  const inc = Math.acos(clamp(c, -1, 1)) * DEG;
  return { P, fa, fb, inc, bend: 180 - inc, la: lu, lb: lv };
}
function solve3(A, b) {
  const d = m => m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1]) - m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0]) + m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]);
  const D = d(A); if (!isFinite(D) || Math.abs(D) < 1e-12) return null;
  const out = [];
  for (let k = 0; k < 3; k++) { const M = A.map((r, i) => r.map((v, j) => j === k ? b[i] : v)); out.push(d(M) / D); }
  return out;
}
function fitCircle(pts) {
  const n = pts.length; if (n < 3) return null;
  let mx = 0, my = 0; for (const p of pts) { mx += p.x; my += p.y; } mx /= n; my /= n;
  let Suu = 0, Svv = 0, Suv = 0, Suuu = 0, Svvv = 0, Suvv = 0, Svuu = 0;
  for (const p of pts) { const u = p.x - mx, v = p.y - my; Suu += u*u; Svv += v*v; Suv += u*v; Suuu += u*u*u; Svvv += v*v*v; Suvv += u*v*v; Svuu += v*u*u; }
  const det = Suu * Svv - Suv * Suv;
  if (Math.abs(det) < 1e-9 * Math.max(1, Suu * Svv)) return null;
  const A = 0.5 * (Suuu + Suvv), B = 0.5 * (Svvv + Svuu);
  const uc = (A * Svv - B * Suv) / det, vc = (B * Suu - A * Suv) / det;
  let cx = uc + mx, cy = vc + my, r = Math.sqrt(uc*uc + vc*vc + (Suu + Svv) / n);
  if (!isFinite(r)) return null;
  for (let it = 0; it < 25 && n > 3; it++) {
    const JTJ = [[0,0,0],[0,0,0],[0,0,0]], JTr = [0,0,0];
    for (const p of pts) {
      const dx = p.x - cx, dy = p.y - cy, dd = Math.hypot(dx, dy) || 1e-9;
      const J = [-dx / dd, -dy / dd, -1], res = dd - r;
      for (let i = 0; i < 3; i++) { JTr[i] -= J[i] * res; for (let j = 0; j < 3; j++) JTJ[i][j] += J[i] * J[j]; }
    }
    const dl = solve3(JTJ, JTr); if (!dl) break;
    const nr = r + dl[2];
    if (!isFinite(nr) || nr <= 0) break;
    cx += dl[0]; cy += dl[1]; r = nr;
    if (Math.hypot(dl[0], dl[1], dl[2]) < 1e-7) break;
  }
  let ss = 0; for (const p of pts) { const e = Math.hypot(p.x - cx, p.y - cy) - r; ss += e * e; }
  return { cx, cy, r, rms: Math.sqrt(ss / n) };
}
function arcSpan(pts, c) {
  const a = pts.map(p => Math.atan2(p.y - c.cy, p.x - c.cx)).sort((x, y) => x - y);
  let gap = 0;
  for (let i = 0; i < a.length; i++) { const nx = i + 1 < a.length ? a[i + 1] : a[0] + 2 * Math.PI; gap = Math.max(gap, nx - a[i]); }
  return 360 - gap * DEG;
}

/* ---------- perspective (Square up) ---------- */
// Solve n×n by Gaussian elimination with partial pivoting.
function solveN(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
// Homography H (row-major 9) taking 4 src points onto 4 dst points.
function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], X = dst[i].x, Y = dst[i].y;
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y);
  }
  const h = solveN(A, b); if (!h) return null;
  return [...h, 1];
}
function applyH(H, p) {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w, w };
}
// Put 4 tapped corners in order: top-left, top-right, bottom-right, bottom-left.
function orderQuad(pts) {
  const c = pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });
  const s = pts.slice().sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x));
  let k = 0; for (let i = 1; i < 4; i++) if (s[i].x + s[i].y < s[k].x + s[k].y) k = i;
  return [0, 1, 2, 3].map(i => s[(k + i) % 4]);
}
function quadArea(q) { let a = 0; for (let i = 0; i < q.length; i++) { const p = q[i], n = q[(i + 1) % q.length]; a += p.x * n.y - n.x * p.y; } return Math.abs(a) / 2; }
function isConvex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-6) return false;
    const s = Math.sign(z); if (!sign) sign = s; else if (s !== sign) return false;
  }
  return true;
}
/* Plan the flattening: where the sheet lands, output size, px per mm.
   longMM/shortMM is the real sheet. maxDim caps the output picture. */
function planSquare(corners, longMM, shortMM, imgW, imgH, maxDim) {
  const q = orderQuad(corners);
  if (!isConvex(q)) return { err: 'Those 4 points don’t make a clean four-sided shape. Tap the sheet’s corners.' };
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const horiz = (d(q[0], q[1]) + d(q[3], q[2])) / 2, vert = (d(q[0], q[3]) + d(q[1], q[2])) / 2;
  const wMM = horiz >= vert ? longMM : shortMM, hMM = horiz >= vert ? shortMM : longMM;
  const area = quadArea(q);
  if (area < 400) return { err: 'The sheet is too small in the photo.' };
  let k = Math.sqrt(area / (wMM * hMM));
  const rect = kk => [{ x: 0, y: 0 }, { x: wMM * kk, y: 0 }, { x: wMM * kk, y: hMM * kk }, { x: 0, y: hMM * kk }];
  let H = homography(q, rect(k)); if (!H) return { err: 'Couldn’t work out the tilt from those points.' };
  // Where the whole photo lands. Keep it to the sheet plus a margin, so steep shots don't explode.
  const W = wMM * k, Hh = hMM * k;
  let x0 = -1.25 * W, y0 = -1.25 * Hh, x1 = 2.25 * W, y1 = 2.25 * Hh;
  const corn = [{ x: 0, y: 0 }, { x: imgW, y: 0 }, { x: imgW, y: imgH }, { x: 0, y: imgH }].map(p => applyH(H, p));
  if (corn.every(p => p.w > 0)) {
    x0 = Math.max(x0, Math.min(...corn.map(p => p.x))); x1 = Math.min(x1, Math.max(...corn.map(p => p.x)));
    y0 = Math.max(y0, Math.min(...corn.map(p => p.y))); y1 = Math.min(y1, Math.max(...corn.map(p => p.y)));
  }
  let f = Math.min(1, maxDim / Math.max(x1 - x0, y1 - y0));
  k *= f; x0 *= f; y0 *= f; x1 *= f; y1 *= f;
  const outW = Math.max(8, Math.round(x1 - x0)), outH = Math.max(8, Math.round(y1 - y0));
  const dst = rect(k).map(p => ({ x: p.x - x0, y: p.y - y0 }));
  const Hinv = homography(dst, q); if (!Hinv) return { err: 'Couldn’t work out the tilt from those points.' };
  // How much the tapped corners disagree with a true rectangle tells us how far to trust the result.
  const aspectSeen = horiz >= vert ? horiz / vert : vert / horiz, aspectReal = longMM / shortMM;
  return { q, k, outW, outH, Hinv, dst, wMM, hMM, keystone: Math.abs(aspectSeen / aspectReal - 1) };
}
// Fill an output RGBA buffer by sampling the source through Hinv (bilinear).
function warpInto(src, sw, sh, out, ow, oh, Hinv, bg) {
  bg = bg || [11, 18, 32];
  const h = Hinv;
  for (let y = 0; y < oh; y++) {
    const py = y + 0.5;
    for (let x = 0; x < ow; x++) {
      const px = x + 0.5, w = h[6] * px + h[7] * py + h[8];
      const sx = (h[0] * px + h[1] * py + h[2]) / w - 0.5, sy = (h[3] * px + h[4] * py + h[5]) / w - 0.5;
      const o = (y * ow + x) * 4;
      if (!(sx >= 0 && sy >= 0 && sx < sw - 1 && sy < sh - 1)) { out[o] = bg[0]; out[o + 1] = bg[1]; out[o + 2] = bg[2]; out[o + 3] = 255; continue; }
      const ix = sx | 0, iy = sy | 0, fx = sx - ix, fy = sy - iy, i = (iy * sw + ix) * 4, j = i + sw * 4;
      for (let c = 0; c < 3; c++) {
        const top = src[i + c] + (src[i + 4 + c] - src[i + c]) * fx, bot = src[j + c] + (src[j + 4 + c] - src[j + c]) * fx;
        out[o + c] = top + (bot - top) * fy;
      }
      out[o + 3] = 255;
    }
  }
}

/* ---------- One tap: find the two flange edges near a tap ----------
   L: luminance of a window (w×h) whose top-left sits at (ox, oy) in the photo.
   Gradient directions vote for edge orientations; each strong orientation is searched
   for straight edge runs, and runs that are long and close to the tap win. */
function findBendEdges(L, w, h, ox, oy, tap, R) {
  const mag = new Float32Array(w * h), ang = new Float32Array(w * h);
  let mmax = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = (L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1]) - (L[i - w - 1] + 2 * L[i - 1] + L[i + w - 1]);
    const gy = (L[i + w - 1] + 2 * L[i + w] + L[i + w + 1]) - (L[i - w - 1] + 2 * L[i - w] + L[i - w + 1]);
    const m = Math.hypot(gx, gy); mag[i] = m; if (m > mmax) mmax = m;
    let a = Math.atan2(gy, gx) * DEG; if (a < 0) a += 180; if (a >= 180) a -= 180; ang[i] = a;
  }
  if (mmax < 40) return null;
  const thr = Math.max(40, 0.22 * mmax);
  const E = []; // edge pixels
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; if (mag[i] < thr) continue;
    const px = ox + x + 0.5, py = oy + y + 0.5;
    if (Math.hypot(px - tap.x, py - tap.y) > R) continue;
    E.push({ x: px, y: py, a: ang[i], m: mag[i] });
  }
  if (E.length < 30) return null;
  // orientation histogram, 1° bins, circular smoothing
  const hist = new Float32Array(180);
  for (const e of E) hist[Math.floor(e.a) % 180] += e.m;
  const sm = new Float32Array(180), K = [1, 4, 6, 4, 1];
  for (let i = 0; i < 180; i++) { let s = 0; for (let k = -2; k <= 2; k++) s += hist[(i + k + 180) % 180] * K[k + 2]; sm[i] = s; }
  const cd = (a, b) => { const d = Math.abs(a - b) % 180; return Math.min(d, 180 - d); };
  const peaks = [];
  for (let i = 0; i < 180; i++) if (sm[i] >= sm[(i + 179) % 180] && sm[i] > sm[(i + 1) % 180] && sm[i] > 0) peaks.push({ a: i + 0.5, v: sm[i] });
  peaks.sort((a, b) => b.v - a.v);
  const keep = [];
  for (const p of peaks) { if (keep.length >= 6) break; if (keep.every(k => cd(k.a, p.a) >= 8) && p.v >= 0.04 * peaks[0].v) keep.push(p); }

  function bestLine(phi) {
    const sel = E.filter(e => cd(e.a, phi) <= 7);
    if (sel.length < 15) return null;
    const nx = Math.cos(phi / DEG), ny = Math.sin(phi / DEG);
    let rmin = Infinity, rmax = -Infinity;
    for (const e of sel) { e.r = e.x * nx + e.y * ny; if (e.r < rmin) rmin = e.r; if (e.r > rmax) rmax = e.r; }
    const nb = Math.floor(rmax - rmin) + 3, rh = new Float32Array(nb);
    for (const e of sel) rh[Math.floor(e.r - rmin) + 1]++;
    const cands = [];
    for (let i = 1; i < nb - 1; i++) { const v = rh[i - 1] + rh[i] + rh[i + 1]; if (v >= 12 && rh[i] >= rh[i - 1] && rh[i] >= rh[i + 1]) cands.push({ r: rmin + i - 0.5, v }); }
    cands.sort((a, b) => b.v - a.v);
    let best = null;
    for (const c of cands.slice(0, 8)) {
      let inl = sel.filter(e => Math.abs(e.r - c.r) <= 2);
      let fit = null;
      for (let pass = 0; pass < 2 && inl.length >= 10; pass++) {
        fit = tls(inl); if (!fit) break;
        inl = sel.filter(e => Math.abs((e.x - fit.cx) * fit.nx + (e.y - fit.cy) * fit.ny) <= 1.5);
      }
      if (!fit || inl.length < 10) continue;
      fit = tls(inl) || fit;
      const ts = inl.map(e => (e.x - fit.cx) * fit.dx + (e.y - fit.cy) * fit.dy).sort((a, b) => a - b);
      // contiguous runs along the line
      let s0 = 0;
      for (let i = 1; i <= ts.length; i++) {
        if (i === ts.length || ts[i] - ts[i - 1] > 6) {
          const n = i - s0, t0 = ts[s0], t1 = ts[i - 1], len = t1 - t0;
          if (n >= 10 && len >= 12 && n >= 0.35 * len) {
            const A = { x: fit.cx + fit.dx * t0, y: fit.cy + fit.dy * t0 }, B = { x: fit.cx + fit.dx * t1, y: fit.cy + fit.dy * t1 };
            const dist = segDist(tap, A, B), score = len * Math.exp(-dist / (0.35 * R));
            if (!best || score > best.score) best = { A, B, len, dist, score, dir: Math.atan2(fit.dy, fit.dx) * DEG, n };
          }
          s0 = i;
        }
      }
    }
    return best;
  }
  const lines = keep.map(p => bestLine(p.a)).filter(Boolean).sort((a, b) => b.score - a.score);
  if (lines.length < 2) return null;
  const A = lines[0], B = lines.find(l => cd(l.dir, A.dir) >= 10);
  if (!B) return null;
  return { a: [A.A, A.B], b: [B.A, B.B], conf: Math.min(A.score, B.score) / Math.max(1, R) };
}
function tls(P) {
  const n = P.length; if (n < 2) return null;
  let cx = 0, cy = 0; for (const p of P) { cx += p.x; cy += p.y; } cx /= n; cy /= n;
  let sxx = 0, syy = 0, sxy = 0; for (const p of P) { const u = p.x - cx, v = p.y - cy; sxx += u * u; syy += v * v; sxy += u * v; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), dx = Math.cos(th), dy = Math.sin(th);
  return { cx, cy, dx, dy, nx: -dy, ny: dx };
}
function segDist(p, a, b) {
  const vx = b.x - a.x, vy = b.y - a.y, L2 = vx * vx + vy * vy || 1;
  const t = clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / L2, 0, 1);
  return Math.hypot(p.x - a.x - t * vx, p.y - a.y - t * vy);
}

/* ---------- trust meter: how sure is a photo reading ----------
   Returns a 95% half-width in the reading's own units (degrees or mm). */
function angleUnc(P, squared) {
  const e = p => (p && p.e) || 1.5;
  const la = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y), lb = Math.hypot(P[3].x - P[2].x, P[3].y - P[2].y);
  const sa = Math.hypot(e(P[0]), e(P[1])) / la, sb = Math.hypot(e(P[2]), e(P[3])) / lb;
  const stat = Math.hypot(sa, sb) * DEG, sys = squared ? 0.15 : 0.35; // sys: lens + not quite square on
  return 2 * Math.hypot(stat, sys);
}
function circleUnc(P, c, span, hole) {
  const n = P.length, eRms = Math.sqrt(P.reduce((s, p) => s + Math.pow((p.e || 1.5), 2), 0) / n);
  const sPt = Math.max(c.rms, eRms), f = Math.max(1, Math.pow(180 / Math.max(span, 15), 1.5));
  const sr = sPt / Math.sqrt(Math.max(1, n - 2)) * f;
  return 2 * (hole ? 2 * sr : sr); // px, 95%
}
function scaleRel(sc) {
  // relative error of px-per-mm, plus out-of-plane / tilt allowance
  const base = sc && sc.rel != null ? sc.rel : 0.01;
  const tilt = sc && sc.squared ? 0.003 : 0.012;
  return Math.hypot(base, tilt);
}
function verdict(dev, tol, unc) {
  if (dev == null || tol == null) return null;
  const a = Math.abs(dev);
  if (a + (unc || 0) <= tol + 1e-9) return 'PASS';
  if (a - (unc || 0) > tol + 1e-9) return 'OUT';
  return 'CHECK';
}

/* ---------- springback physics (first guess before you log bends) ----------
   Gardiner: Ri/Rf = 4x³ − 3x + 1, x = Ri·Sy/(E·t). Ratio K = bend after / bend before. */
// sy: yield, uts: tensile (MPa); e: modulus (MPa). Flow stress = average, to allow for work hardening.
const MAT = {
  '5052-H32 Al': { sy: 193, uts: 228, e: 70300 }, '6061-T6 Al': { sy: 276, uts: 310, e: 68900 }, '3003-H14 Al': { sy: 145, uts: 150, e: 68900 },
  '2024-T3 Al': { sy: 345, uts: 483, e: 73100 }, '304 SS': { sy: 275, uts: 600, e: 193000 }, '316 SS': { sy: 275, uts: 580, e: 193000 },
  'CRS 1008/1010': { sy: 250, uts: 340, e: 200000 }, 'Galvanized': { sy: 230, uts: 330, e: 200000 }, 'Ti CP Gr2': { sy: 345, uts: 485, e: 105000 },
  'Ti-6Al-4V': { sy: 880, uts: 950, e: 114000 }
};
const ratioRR = (m, tMM, riMM) => { const x = riMM * ((m.sy + m.uts) / 2) / (m.e * tMM); return 4 * x * x * x - 3 * x + 1; }; // Ri/Rf
// Springback for forming at radius riMM: K (bend after/before) and the radius it relaxes to.
function physK(mat, tMM, riMM) {
  const m = MAT[mat]; if (!m || !(tMM > 0) || !(riMM > 0)) return null;
  const ratio = ratioRR(m, tMM, riMM);
  if (!(ratio > 0.05)) return { K: null, tooSoft: true };
  const rf = riMM / ratio;
  return { K: (2 * riMM / tMM + 1) / (2 * rf / tMM + 1), rf };
}
// The radius to form at so the part relaxes to wantMM (rolls, hydroform, big radii).
function formRadius(mat, tMM, wantMM) {
  const m = MAT[mat]; if (!m || !(tMM > 0) || !(wantMM > 0)) return null;
  let lo = wantMM * 0.05, hi = wantMM;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2, r = ratioRR(m, tMM, mid); const rf = r > 0 ? mid / r : Infinity; if (rf > wantMM) hi = mid; else lo = mid; }
  const ri = (lo + hi) / 2, r = ratioRR(m, tMM, ri);
  return r > 0.05 ? ri : null;
}
// Logged bends → mean ratio K (bend-from-flat after / before).
function logK(items) {
  const ks = items.map(e => { const bi = 180 - e.prog, bf = 180 - e.meas; return bi > 5 && bf > 0 ? bf / bi : null; }).filter(k => k != null && k > 0.5 && k <= 1.1);
  if (!ks.length) return null;
  const m = ks.reduce((a, b) => a + b, 0) / ks.length;
  const sd = ks.length > 1 ? Math.sqrt(ks.reduce((a, b) => a + (b - m) * (b - m), 0) / (ks.length - 1)) : null;
  return { K: m, n: ks.length, sd };
}
// Program angle (included) that should come off the brake at `want` (included).
function programFor(want, K) { const bf = 180 - want; return 180 - bf / K; }

root.ScribeGeo = { clamp, lineAngle, fitCircle, arcSpan, homography, applyH, orderQuad, planSquare, warpInto, findBendEdges, segDist,
  angleUnc, circleUnc, scaleRel, verdict, MAT, physK, formRadius, logK, programFor };
})(typeof window !== 'undefined' ? window : globalThis);
