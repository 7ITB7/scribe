/* Scribe app: measuring, Square up, One tap, trust meter, log, springback.
   AI (ai.js) and Job mode (job.js) plug in through window.Scribe. */
(() => {
'use strict';
const G = window.ScribeGeo;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const MONO = '"Plex Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const MM = 25.4;
const clamp = G.clamp;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('scribe.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('scribe.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
};
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : null; };

const MODES = {
  angle:  { label: 'Angle',  max: 4 },
  radius: { label: 'Radius', max: 60 },
  hole:   { label: 'Hole Ø', max: 60 },
  length: { label: 'Length', max: 2 },
};
const COL = { a: '#ffd36b', b: '#7fd6ff', ref: '#8ff0be', w: '#ffffff', sq: '#8fb8ff', ai: '#c7a6ff', out: '#ff5d57', check: '#f4bb4a' };
const SHEETS = {
  letter:  { l: 11 * MM, s: 8.5 * MM, name: 'Letter paper' },
  a4:      { l: 297, s: 210, name: 'A4 paper' },
  card35:  { l: 3.5 * MM, s: 2 * MM, name: 'Business card' },
  index35: { l: 5 * MM, s: 3 * MM, name: 'Index card' },
};

const savedSpecs = store.get('specs', {}) || {};
const S = {
  mode: 'angle',
  unit: store.get('unit', 'in') === 'mm' ? 'mm' : 'in',
  snap: store.get('snap', true) !== false,
  img: null, imgCtx: null, imgW: 0, imgH: 0,
  view: { s: 1, ox: 0, oy: 0 }, userMoved: false,
  pts: { angle: [], radius: [], hole: [], length: [] },
  scalePts: [], scaleMode: false, pxPerMM: null, scaleRefMM: null, scaleBackup: null, scaleRel: null,
  squared: false, sqMode: false, sqPts: [],
  autoArm: false,
  marks: [],            // AI rings from Defect Doctor, in photo pixels
  specs: {
    angle:  Object.assign({ t: 90, tol: 1 }, savedSpecs.angle),
    radius: Object.assign({ t: null, tol: null }, savedSpecs.radius),
    hole:   Object.assign({ t: null, tol: null }, savedSpecs.hole),
    length: Object.assign({ t: null, tol: null }, savedSpecs.length),
  },
  result: null, lastAngle: null, loupe: null,
  job: null,            // set by job.js while a guided check is open
};
let log = store.get('log', []); if (!Array.isArray(log)) log = [];
let sb = store.get('sb', []); if (!Array.isArray(sb)) sb = [];
const hooks = {};       // filled by ai.js / job.js

/* ---------- units ---------- */
const uLbl = () => S.unit;
const toU = mm => S.unit === 'in' ? mm / MM : mm;
const fromU = v => S.unit === 'in' ? v * MM : v;
const fmtU = mm => S.unit === 'in' ? (mm / MM).toFixed(3) : mm.toFixed(2);
const roundU = mm => +toU(mm).toFixed(S.unit === 'in' ? 4 : 3);

/* ---------- DOM refs ---------- */
const stage = $('#stage'), cv = $('#cv'), ctx = cv.getContext('2d');
const hintEl = $('#hint'), toastEl = $('#toast');
let dpr = 1, cw = 0, ch = 0;

function toast(msg, ms) {
  toastEl.textContent = msg; toastEl.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => toastEl.classList.remove('show'), ms || 1900);
}
function buzz() { try { navigator.vibrate && navigator.vibrate(8); } catch (e) {} }

/* ---------- bottom sheet ---------- */
const sheetEl = $('#sheet'), sheetBody = $('#sheetBody');
function openSheet(html, onClose) {
  if (typeof html === 'string') sheetBody.innerHTML = html; else { sheetBody.replaceChildren(html); }
  sheetEl.hidden = false; openSheet._close = onClose || null;
  sheetBody.scrollTop = 0;
  return sheetBody;
}
function closeSheet() { if (sheetEl.hidden) return; sheetEl.hidden = true; sheetBody.innerHTML = ''; const f = openSheet._close; openSheet._close = null; if (f) f(); }
sheetEl.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

/* ---------- canvas / view ---------- */
function resize() {
  const r = stage.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  cw = r.width; ch = r.height;
  cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
  if (S.img && !S.userMoved) fit();
  draw();
}
if (window.ResizeObserver) new ResizeObserver(resize).observe(stage); else window.addEventListener('resize', resize);
function fit() {
  if (!S.img || !cw) return;
  const pad = 10, s = Math.min((cw - pad * 2) / S.imgW, (ch - pad * 2) / S.imgH);
  S.view = { s, ox: (cw - S.imgW * s) / 2, oy: (ch - S.imgH * s) / 2 };
  S.userMoved = false;
}
const minS = () => S.img ? Math.min((cw - 20) / S.imgW, (ch - 20) / S.imgH) * 0.6 : 0.1;
const maxS = () => 24;
function zoomAt(p, k) {
  const s = clamp(S.view.s * k, minS(), maxS());
  const ix = (p.x - S.view.ox) / S.view.s, iy = (p.y - S.view.oy) / S.view.s;
  S.view = { s, ox: p.x - ix * s, oy: p.y - iy * s }; S.userMoved = true; draw();
}
const sp = p => ({ x: p.x * S.view.s + S.view.ox, y: p.y * S.view.s + S.view.oy });
const toImg = (x, y) => ({ x: (x - S.view.ox) / S.view.s, y: (y - S.view.oy) / S.view.s });
const inImg = p => p.x >= 0 && p.y >= 0 && p.x <= S.imgW && p.y <= S.imgH;
const clampImg = p => ({ x: clamp(p.x, 0, S.imgW), y: clamp(p.y, 0, S.imgH) });

/* ---------- image loading ---------- */
['#inCam', '#inLib'].forEach(id => { const inp = $(id); inp.addEventListener('change', () => { const f = inp.files && inp.files[0]; loadFile(f); try { inp.value = ''; } catch (e) {} }); });
$$('[data-pick]').forEach(b => b.addEventListener('click', () => {
  const inp = $(b.dataset.pick === 'cam' ? '#inCam' : '#inLib');
  try { inp.click(); } catch (e) { toast('Photo picker blocked here'); }
}));
stage.addEventListener('dragover', e => { e.preventDefault(); });
stage.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) loadFile(f); });
function loadFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file), im = new Image();
  im.onload = () => { setImage(im); URL.revokeObjectURL(url); };
  im.onerror = () => { URL.revokeObjectURL(url); toast('Could not open that image'); };
  im.src = url;
}
function setImage(src) {
  const w0 = src.naturalWidth || src.width, h0 = src.naturalHeight || src.height;
  const k = Math.min(1, 2400 / Math.max(w0, h0));
  const w = Math.round(w0 * k), h = Math.round(h0 * k);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  S.img = c; S.imgCtx = g; S.imgW = w; S.imgH = h;
  for (const m in S.pts) S.pts[m] = [];
  S.scalePts = []; S.pxPerMM = null; S.scaleRefMM = null; S.scaleRel = null; S.scaleMode = false; S.scaleBackup = null;
  S.squared = false; S.sqMode = false; S.sqPts = []; S.autoArm = false; S.marks = [];
  $('#scalePanel').hidden = true; $('#squarePanel').hidden = true; $('#empty').hidden = true;
  fit(); update();
  if (hooks.imageChanged) hooks.imageChanged();
}

/* ---------- demo part ---------- */
function makeDemo() {
  const W = 1600, H = 1200, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#1b1f27'); bg.addColorStop(1, '#13161c');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,.04)'; g.lineWidth = 1;
  for (let x = 0; x < W; x += 50) { g.beginPath(); g.moveTo(x + .5, 0); g.lineTo(x + .5, H); g.stroke(); }
  for (let y = 0; y < H; y += 50) { g.beginPath(); g.moveTo(0, y + .5); g.lineTo(W, y + .5); g.stroke(); }
  const PPI = 200, V = { x: 430, y: 770 }, inc = 92.4 * Math.PI / 180, T = 0.125 * PPI, Ri = 0.300 * PPI, Rc = Ri + T / 2;
  const uB = { x: Math.cos(inc), y: -Math.sin(inc) };
  const endA = { x: V.x + 880, y: V.y }, endB = { x: V.x + uB.x * 600, y: V.y + uB.y * 600 };
  g.strokeStyle = '#c3c9d2'; g.lineWidth = T; g.lineCap = 'butt'; g.lineJoin = 'miter';
  g.beginPath(); g.moveTo(endA.x, endA.y); g.arcTo(V.x, V.y, endB.x, endB.y, Rc); g.lineTo(endB.x, endB.y); g.stroke();
  g.fillStyle = '#b4bbc5'; g.fillRect(1010, 150, 470, 290);
  g.fillStyle = '#1a1c21'; g.beginPath(); g.arc(1245, 295, 0.1875 * PPI, 0, Math.PI * 2); g.fill();
  const rx = 200, ry = 960, rl = 6 * PPI;
  g.fillStyle = '#dfe3e8'; g.fillRect(rx - 30, ry, rl + 60, 110);
  g.fillStyle = '#111';
  for (let i = 0; i <= 96; i++) {
    const x = rx + i * PPI / 16, L = i % 16 === 0 ? 52 : i % 8 === 0 ? 38 : i % 4 === 0 ? 28 : i % 2 === 0 ? 20 : 12;
    g.fillRect(Math.round(x) - 1, ry, 2, L);
  }
  g.font = 'bold 26px Arial'; g.textAlign = 'center';
  for (let i = 1; i < 6; i++) g.fillText(String(i), rx + i * PPI, ry + 84);
  g.textAlign = 'left'; g.fillStyle = 'rgba(255,255,255,.55)'; g.font = '600 24px Arial';
  g.fillText('DEMO PART  ·  92.4° included  ·  inside R .300"  ·  hole Ø .375"  ·  6" rule', 40, 60);
  return { canvas: c, p1: { x: rx, y: ry + 70, e: 0.6 }, p2: { x: rx + 5 * PPI, y: ry + 70, e: 0.6 }, mm: 5 * MM };
}
$('#demoBtn').addEventListener('click', () => {
  const d = makeDemo(); setImage(d.canvas);
  setScale([d.p1, d.p2], d.mm);
  update(); toast('Demo part loaded. Try One tap near the bend.', 2600);
});

/* ---------- scale helpers ---------- */
function setScale(P, mm) {
  const d = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y);
  S.scalePts = P; S.scaleRefMM = mm; S.pxPerMM = d / mm;
  S.scaleRel = Math.hypot(P[0].e || 1.5, P[1].e || 1.5) / d;
}

/* ---------- edge snap ---------- */
function snapEdge(ip) {
  const r = clamp(Math.round(13 / S.view.s), 2, 40);
  const x0 = Math.max(1, Math.floor(ip.x - r)), y0 = Math.max(1, Math.floor(ip.y - r));
  const x1 = Math.min(S.imgW - 2, Math.ceil(ip.x + r)), y1 = Math.min(S.imgH - 2, Math.ceil(ip.y + r));
  const w = x1 - x0 + 3, h = y1 - y0 + 3;
  if (w < 5 || h < 5) return null;
  let data; try { data = S.imgCtx.getImageData(x0 - 1, y0 - 1, w, h).data; } catch (e) { return null; }
  const L = new Float32Array(w * h);
  for (let i = 0, j = 0; i < L.length; i++, j += 4) L[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  let best = 0, bx = ip.x, by = ip.y;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const ax = x0 - 1 + x + 0.5, ay = y0 - 1 + y + 0.5;
    const dd = Math.hypot(ax - ip.x, ay - ip.y); if (dd > r) continue;
    const i = y * w + x;
    const gx = (L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1]) - (L[i - w - 1] + 2 * L[i - 1] + L[i + w - 1]);
    const gy = (L[i + w - 1] + 2 * L[i + w] + L[i + w + 1]) - (L[i - w - 1] + 2 * L[i - w] + L[i - w + 1]);
    const m = Math.hypot(gx, gy) * (1 - 0.35 * dd / r);
    if (m > best) { best = m; bx = ax; by = ay; }
  }
  return best < 60 ? null : { x: bx, y: by, e: 0.8 };
}
// How far off a hand-placed point probably is, in photo pixels.
const tapErr = () => Math.max(0.6, 4 / S.view.s);
const aimErr = () => Math.max(0.5, 1.5 / Math.max(S.view.s * 3, 3));

/* ---------- One tap: find both flange edges ---------- */
function autoAngle(ip) {
  const R = Math.round(clamp(170 / S.view.s, 50, 0.32 * Math.min(S.imgW, S.imgH)));
  const x0 = Math.max(0, Math.floor(ip.x - R)), y0 = Math.max(0, Math.floor(ip.y - R));
  const x1 = Math.min(S.imgW, Math.ceil(ip.x + R)), y1 = Math.min(S.imgH, Math.ceil(ip.y + R));
  const w = x1 - x0, h = y1 - y0; if (w < 20 || h < 20) return null;
  let data; try { data = S.imgCtx.getImageData(x0, y0, w, h).data; } catch (e) { return null; }
  // light blur cuts phone-photo noise before finding edges
  const L0 = new Float32Array(w * h), L = new Float32Array(w * h);
  for (let i = 0, j = 0; i < L0.length; i++, j += 4) L0[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h) { const k = (dx ? 1 : 2) * (dy ? 1 : 2); s += L0[yy * w + xx] * k; n += k; } }
    L[y * w + x] = s / n;
  }
  return G.findBendEdges(L, w, h, x0, y0, ip, R);
}
function runAuto(ip) {
  const r = autoAngle(ip);
  S.autoArm = false;
  if (!r) { flashHint('Couldn’t find two clean edges there. Zoom in on the bend and try again, or tap the 4 points yourself.'); update(); return; }
  S.pts.angle = [r.a[0], r.a[1], r.b[0], r.b[1]].map(p => ({ x: p.x, y: p.y, e: 0.5 }));
  buzz(); update();
  toast('Edges found. Drag any point to adjust.');
}

/* ---------- placing points ---------- */
function placePoint(ip, aimed) {
  if (!inImg(ip)) return;
  if (S.autoArm && S.mode === 'angle' && !S.scaleMode && !S.sqMode) { runAuto(ip); return; }
  let p = { x: ip.x, y: ip.y, e: aimed ? aimErr() : tapErr() };
  if (S.snap && !aimed) { const s = snapEdge(ip); if (s) p = s; }
  if (S.sqMode) {
    if (S.sqPts.length < 4) { S.sqPts.push(aimed || !S.snap ? p : { x: ip.x, y: ip.y, e: tapErr() }); buzz(); }
    renderSquarePanel(); update(); return;
  }
  if (S.scaleMode) {
    if (S.scalePts.length < 2) { S.scalePts.push(p); buzz(); if (S.scalePts.length === 2) openScalePanel(); }
    update(); return;
  }
  const arr = S.pts[S.mode];
  if (arr.length >= MODES[S.mode].max) { flashHint('All points placed. Drag to adjust, or clear.'); return; }
  arr.push(p); buzz(); update();
}
function hitTest(x, y) {
  const list = S.sqMode ? S.sqPts.map((p, i) => ({ k: 'sq', i, p }))
    : S.scaleMode ? S.scalePts.map((p, i) => ({ k: 'scale', i, p }))
    : S.pts[S.mode].map((p, i) => ({ k: 'mode', i, p }));
  let best = null, bd = 26;
  for (const h of list) { const q = sp(h.p), d = Math.hypot(q.x - x, q.y - y); if (d < bd) { bd = d; best = h; } }
  return best;
}
function setPt(h, p) {
  p.e = aimErr();
  if (h.k === 'scale') S.scalePts[h.i] = p;
  else if (h.k === 'sq') { S.sqPts[h.i] = p; renderSquarePanel(); }
  else S.pts[S.mode][h.i] = p;
}

/* ---------- pointer gestures ---------- */
const ptrs = new Map(); let GS = null, holdTimer = 0;
const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
cv.addEventListener('pointerdown', e => {
  if (!S.img) return;
  e.preventDefault();
  try { cv.setPointerCapture(e.pointerId); } catch (_) {}
  const p = pos(e); ptrs.set(e.pointerId, p);
  clearTimeout(holdTimer);
  if (ptrs.size === 1) {
    const h = S.autoArm ? null : hitTest(p.x, p.y);
    if (h) { const q = sp(h.p); GS = { type: 'drag', h, offx: q.x - p.x, offy: q.y - p.y, sx: p.x, sy: p.y, qx: q.x, qy: q.y, moved: false }; S.loupe = { fx: p.x, fy: p.y, ix: h.p.x, iy: h.p.y }; draw(); }
    else {
      GS = { type: 'tap', sx: p.x, sy: p.y, ox: S.view.ox, oy: S.view.oy };
      holdTimer = setTimeout(() => { if (GS && GS.type === 'tap' && ptrs.size === 1) { GS.type = 'aim'; const cur = [...ptrs.values()][0]; const ip = toImg(cur.x, cur.y); S.loupe = { fx: cur.x, fy: cur.y, ix: ip.x, iy: ip.y }; buzz(); draw(); } }, 320);
    }
  } else if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    GS = { type: 'pinch', d0: Math.max(10, dist(a, b)), s0: S.view.s, m0: mid(a, b), ox0: S.view.ox, oy0: S.view.oy };
    S.loupe = null; draw();
  }
}, { passive: false });
cv.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId) || !GS) return;
  const p = pos(e); ptrs.set(e.pointerId, p);
  if (GS.type === 'pinch' && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()], m = mid(a, b);
    const s = clamp(GS.s0 * dist(a, b) / GS.d0, minS(), maxS());
    const ix = (GS.m0.x - GS.ox0) / GS.s0, iy = (GS.m0.y - GS.oy0) / GS.s0;
    S.view = { s, ox: m.x - ix * s, oy: m.y - iy * s }; S.userMoved = true; draw();
  } else if (GS.type === 'tap' || GS.type === 'pan') {
    const dx = p.x - GS.sx, dy = p.y - GS.sy;
    if (GS.type === 'tap' && Math.hypot(dx, dy) > 8) { GS.type = 'pan'; clearTimeout(holdTimer); }
    if (GS.type === 'pan') { S.view.ox = GS.ox + dx; S.view.oy = GS.oy + dy; S.userMoved = true; draw(); }
  } else if (GS.type === 'aim') {
    const ip = toImg(p.x, p.y); S.loupe = { fx: p.x, fy: p.y, ix: ip.x, iy: ip.y }; draw();
  } else if (GS.type === 'drag') {
    if (!GS.moved && Math.hypot(p.x - GS.sx, p.y - GS.sy) < 5) return;
    GS.moved = true;
    const ip = clampImg(toImg(p.x + GS.offx, p.y + GS.offy));
    setPt(GS.h, ip); S.loupe = { fx: p.x, fy: p.y, ix: ip.x, iy: ip.y }; update();
  }
}, { passive: false });
function endPtr(e) {
  if (!ptrs.has(e.pointerId)) return;
  const p = pos(e); ptrs.delete(e.pointerId); clearTimeout(holdTimer);
  if (GS && ptrs.size === 0) {
    if (GS.type === 'tap') placePoint(toImg(p.x, p.y), false);
    else if (GS.type === 'aim' && S.loupe) placePoint({ x: S.loupe.ix, y: S.loupe.iy }, true);
    else if (GS.type === 'drag' && !GS.moved && Math.hypot(p.x - GS.qx, p.y - GS.qy) > 9) placePoint(toImg(p.x, p.y), false);
  }
  if (ptrs.size === 0) { GS = null; S.loupe = null; draw(); }
  else if (GS && GS.type === 'pinch') GS = { type: 'idle' };
}
cv.addEventListener('pointerup', endPtr);
cv.addEventListener('pointercancel', e => { ptrs.delete(e.pointerId); clearTimeout(holdTimer); if (!ptrs.size) { GS = null; S.loupe = null; draw(); } });
cv.addEventListener('wheel', e => { if (!S.img) return; e.preventDefault(); zoomAt(pos(e), Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
$('#fitBtn').addEventListener('click', () => { if (!S.img) return; fit(); draw(); renderHint(); });
document.addEventListener('gesturestart', e => e.preventDefault());

/* ---------- drawing ---------- */
function rr(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function tag(x, y, text, color, big) {
  ctx.save(); ctx.font = (big ? '600 15px ' : '600 11px ') + MONO;
  const w = ctx.measureText(text).width + (big ? 14 : 8), h = big ? 24 : 17;
  x = clamp(x, 4, cw - w - 4); y = clamp(y, h + 4, ch - 4);
  ctx.fillStyle = 'rgba(5,12,26,.9)'; rr(x, y - h, w, h, 5); ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.fillText(text, x + (big ? 7 : 4), y - h / 2 + 0.5);
  ctx.restore();
}
function lineS(p, q, color, w, dash, alpha) {
  ctx.save(); if (alpha != null) ctx.globalAlpha = alpha; ctx.lineCap = 'round';
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.lineWidth = w + 3; ctx.strokeStyle = 'rgba(2,6,14,.75)'; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke();
  ctx.restore();
}
function seg(a, b, color, w = 2, dash, alpha) { lineS(sp(a), sp(b), color, w, dash, alpha); }
function extLine(a, b, color, alpha) {
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, k = 6000 / L;
  seg({ x: a.x - dx * k, y: a.y - dy * k }, { x: b.x + dx * k, y: b.y + dy * k }, color, 1.2, [6, 6], alpha);
}
function dot(p, color, label) {
  const q = sp(p);
  ctx.save();
  ctx.beginPath(); ctx.arc(q.x, q.y, 9, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fill();
  ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(2,6,14,.85)'; ctx.stroke();
  ctx.lineWidth = 1.8; ctx.strokeStyle = color; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(q.x - 4, q.y); ctx.lineTo(q.x + 4, q.y); ctx.moveTo(q.x, q.y - 4); ctx.lineTo(q.x, q.y + 4);
  ctx.lineWidth = 1.4; ctx.strokeStyle = color; ctx.stroke();
  ctx.restore();
  if (label) tag(q.x + 11, q.y - 10, label, color, false);
}
function draw() {
  if (!cw) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  if (!S.img) return;
  const { s, ox, oy } = S.view;
  ctx.imageSmoothingEnabled = s < 2.5;
  ctx.drawImage(S.img, ox, oy, S.imgW * s, S.imgH * s);
  drawMarks();
  if (S.sqMode) drawSquare();
  else {
    drawScale();
    if (!S.scaleMode) drawMode();
  }
  drawLoupe();
}
function drawSquare() {
  const P = S.sqPts;
  if (P.length === 4) {
    const q = G.orderQuad(P).map(sp);
    ctx.save(); ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath();
    ctx.fillStyle = 'rgba(143,184,255,.12)'; ctx.fill(); ctx.restore();
    for (let i = 0; i < 4; i++) lineS(q[i], q[(i + 1) % 4], COL.sq, 1.6, [7, 5]);
  } else for (let i = 1; i < P.length; i++) seg(P[i - 1], P[i], COL.sq, 1.2, [5, 5], 0.6);
  P.forEach((p, i) => dot(p, COL.sq, String(i + 1)));
}
function drawMarks() {
  if (!S.marks.length) return;
  S.marks.forEach((m, i) => {
    const c = sp(m), r = Math.max(16, m.r * S.view.s), col = m.sev === 'high' ? COL.out : m.sev === 'medium' ? COL.check : COL.ai;
    ctx.save();
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(2,6,14,.7)'; ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = col; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    tag(c.x + r * 0.72, c.y - r * 0.72, String(i + 1), col, true);
  });
}
function drawScale() {
  const P = S.scalePts; if (!P.length) return;
  const active = S.scaleMode;
  if (P.length === 2) {
    seg(P[0], P[1], COL.ref, active ? 2 : 1.4, [8, 5], active ? 1 : 0.7);
    const m = sp({ x: (P[0].x + P[1].x) / 2, y: (P[0].y + P[1].y) / 2 });
    tag(m.x + 8, m.y - 8, S.pxPerMM && !active ? `REF ${fmtU(S.scaleRefMM)} ${uLbl()}` : 'REF ?', COL.ref, false);
  }
  if (active) P.forEach((p, i) => dot(p, COL.ref, String(i + 1)));
}
function drawMode() {
  const m = S.mode, P = S.pts[m], R = S.result || {};
  if (m === 'angle') {
    if (P.length >= 2) extLine(P[0], P[1], COL.a, 0.55);
    if (P.length >= 4) extLine(P[2], P[3], COL.b, 0.55);
    const g = R.geo;
    if (g && g.P) {
      seg(g.P, g.fa, COL.a, 2.2); seg(g.P, g.fb, COL.b, 2.2);
      const c = sp(g.P);
      const a1 = Math.atan2(g.fa.y - g.P.y, g.fa.x - g.P.x), a2 = Math.atan2(g.fb.y - g.P.y, g.fb.x - g.P.x);
      let d = a2 - a1; while (d > Math.PI) d -= 2 * Math.PI; while (d <= -Math.PI) d += 2 * Math.PI;
      ctx.save(); ctx.lineWidth = 4.5; ctx.strokeStyle = 'rgba(2,6,14,.7)';
      ctx.beginPath(); ctx.arc(c.x, c.y, 44, a1, a1 + d, d < 0); ctx.stroke();
      ctx.lineWidth = 2; ctx.strokeStyle = COL.w; ctx.beginPath(); ctx.arc(c.x, c.y, 44, a1, a1 + d, d < 0); ctx.stroke(); ctx.restore();
      const am = a1 + d / 2;
      tag(c.x + Math.cos(am) * 64 - 30, c.y + Math.sin(am) * 64 + 10, g.inc.toFixed(1) + '°', COL.w, true);
    }
    P.forEach((p, i) => dot(p, i < 2 ? COL.a : COL.b, (i < 2 ? 'A' : 'B') + (i % 2 + 1)));
  } else if (m === 'radius' || m === 'hole') {
    const c = R.geo;
    if (c && c.r) {
      const cc = sp({ x: c.cx, y: c.cy }), rs = c.r * S.view.s;
      ctx.save(); ctx.setLineDash([7, 5]);
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(2,6,14,.7)'; ctx.beginPath(); ctx.arc(cc.x, cc.y, rs, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1.6; ctx.strokeStyle = COL.b; ctx.beginPath(); ctx.arc(cc.x, cc.y, rs, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      lineS({ x: cc.x - 7, y: cc.y }, { x: cc.x + 7, y: cc.y }, COL.b, 1.4); lineS({ x: cc.x, y: cc.y - 7 }, { x: cc.x, y: cc.y + 7 }, COL.b, 1.4);
      const angs = P.map(p => Math.atan2(p.y - c.cy, p.x - c.cx));
      let sx = 0, sy = 0; angs.forEach(a => { sx += Math.cos(a); sy += Math.sin(a); });
      const am = (Math.abs(sx) + Math.abs(sy) > 1e-3) ? Math.atan2(sy, sx) : 0;
      const edge = { x: cc.x + Math.cos(am) * rs, y: cc.y + Math.sin(am) * rs };
      const txt = R.value == null ? '' : (m === 'hole' ? 'Ø ' : 'R ') + R.main + (R.kind === 'px' ? ' px' : '');
      if (m === 'hole') lineS({ x: cc.x - Math.cos(am) * rs, y: cc.y - Math.sin(am) * rs }, edge, COL.w, 1.6);
      else lineS(cc, edge, COL.w, 1.6);
      if (txt) tag((cc.x + edge.x) / 2 + 8, (cc.y + edge.y) / 2 - 6, txt, COL.w, true);
    }
    P.forEach((p, i) => dot(p, COL.a, P.length <= 12 ? String(i + 1) : ''));
  } else if (m === 'length') {
    if (P.length === 2) {
      const a = sp(P[0]), b = sp(P[1]);
      lineS(a, b, COL.a, 2.2);
      const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L * 10, ny = dx / L * 10;
      lineS({ x: a.x - nx, y: a.y - ny }, { x: a.x + nx, y: a.y + ny }, COL.a, 2);
      lineS({ x: b.x - nx, y: b.y - ny }, { x: b.x + nx, y: b.y + ny }, COL.a, 2);
      if (R.value != null) tag((a.x + b.x) / 2 + 10, (a.y + b.y) / 2 - 10, R.main + (R.kind === 'px' ? ' px' : ' ' + uLbl()), COL.w, true);
    }
    P.forEach((p, i) => dot(p, COL.a, String(i + 1)));
  }
}
function drawLoupe() {
  const L = S.loupe; if (!L) return;
  const R = Math.min(64, Math.min(cw, ch) * 0.22), left = L.fx > cw / 2;
  const cx = left ? R + 12 : cw - R - 12, cy = R + 12;
  const z = Math.max(S.view.s * 3, 3), half = R / z;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = '#000'; ctx.fillRect(cx - R, cy - R, 2 * R, 2 * R);
  ctx.imageSmoothingEnabled = false;
  const sx = L.ix - half, sy = L.iy - half, sw = 2 * half, k = (2 * R) / sw;
  const x0 = Math.max(0, sx), y0 = Math.max(0, sy), x1 = Math.min(S.imgW, sx + sw), y1 = Math.min(S.imgH, sy + sw);
  if (x1 > x0 && y1 > y0) ctx.drawImage(S.img, x0, y0, x1 - x0, y1 - y0, cx - R + (x0 - sx) * k, cy - R + (y0 - sy) * k, (x1 - x0) * k, (y1 - y0) * k);
  ctx.restore();
  ctx.save();
  ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(2,6,14,.85)'; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 2; ctx.strokeStyle = COL.a; ctx.stroke();
  ctx.strokeStyle = COL.a; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(cx - R + 6, cy); ctx.lineTo(cx - 5, cy); ctx.moveTo(cx + 5, cy); ctx.lineTo(cx + R - 6, cy);
  ctx.moveTo(cx, cy - R + 6); ctx.lineTo(cx, cy - 5); ctx.moveTo(cx, cy + 5); ctx.lineTo(cx, cy + R - 6); ctx.stroke();
  ctx.restore();
}

/* ---------- compute & readout ---------- */
function compute() {
  const m = S.mode, P = S.pts[m];
  const R = { value: null, kind: null, main: '—', unit: '', sub: '', warn: '', geo: null, status: null, dev: null, unc: null };
  const sc = { rel: S.scaleRel, squared: S.squared };
  if (m === 'angle') {
    if (P.length === 4) {
      const g = G.lineAngle(P[0], P[1], P[2], P[3]);
      if (!g) R.warn = 'Points too close together. Spread them out.';
      else if (g.parallel) R.warn = 'Those lines are parallel. Re-check your taps.';
      else {
        R.geo = g; R.value = g.inc; R.kind = 'deg'; R.main = g.inc.toFixed(1); R.unit = '° incl'; S.lastAngle = g.inc;
        R.unc = G.angleUnc(P, S.squared);
        R.sub = `Bend ${g.bend.toFixed(1)}° from flat · photo ±${R.unc.toFixed(2)}°`;
      }
    } else R.sub = `${P.length}/4 points`;
  } else if (m === 'radius' || m === 'hole') {
    if (P.length >= 3) {
      const c = G.fitCircle(P);
      if (!c) R.warn = 'Points are in a straight line. Tap along the curve.';
      else {
        R.geo = c;
        const span = G.arcSpan(P, c), size = m === 'hole' ? 2 * c.r : c.r, uPx = G.circleUnc(P, c, span, m === 'hole');
        if (S.pxPerMM) {
          R.value = size / S.pxPerMM; R.kind = 'mm'; R.main = fmtU(R.value); R.unit = ' ' + uLbl();
          R.unc = Math.hypot(uPx / S.pxPerMM, 2 * R.value * G.scaleRel(sc));
        } else { R.value = size; R.kind = 'px'; R.main = size.toFixed(1); R.unit = ' px'; R.unc = uPx; }
        R.sub = `${P.length} pts · ${Math.round(span)}° of arc · photo ±${R.kind === 'px' ? R.unc.toFixed(1) + 'px' : fmtU(R.unc)}`;
        if (c.rms > Math.max(1.5, 0.03 * c.r)) R.warn = 'Points don’t sit on one circle. Check your taps.';
        else if (m === 'radius' && span < 40) R.warn = 'Short arc. Spread points over the whole bend.';
        else if (m === 'hole' && span < 200) R.warn = 'Tap all the way around the hole.';
        else if (P.length < 5) R.warn = 'Add a few more points to firm it up.';
        if (!S.pxPerMM) R.warn = 'Set scale to read in ' + uLbl() + '.';
      }
    } else R.sub = `${P.length}/3 points min · 5–8 is better`;
  } else if (m === 'length') {
    if (P.length === 2) {
      const d = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y), uPx = 2 * Math.hypot(P[0].e || 1.5, P[1].e || 1.5);
      if (S.pxPerMM) {
        R.value = d / S.pxPerMM; R.kind = 'mm'; R.main = fmtU(R.value); R.unit = ' ' + uLbl();
        R.unc = Math.hypot(uPx / S.pxPerMM, 2 * R.value * G.scaleRel(sc));
        R.sub = `photo ±${fmtU(R.unc)}`;
      } else { R.value = d; R.kind = 'px'; R.main = d.toFixed(1); R.unit = ' px'; R.warn = 'Set scale to read in ' + uLbl() + '.'; }
    } else R.sub = `${P.length}/2 points`;
  }
  const spc = S.specs[m];
  if (R.value != null && R.kind !== 'px' && spc.t != null) {
    R.dev = R.value - spc.t;
    if (spc.tol != null) R.status = G.verdict(R.dev, spc.tol, R.unc);
  }
  return R;
}
function renderReadout() {
  const R = S.result;
  $('#valMain').textContent = R.main; $('#valUnit').textContent = R.unit;
  $('#sub').innerHTML = esc(R.sub) + (R.warn ? (R.sub ? ' · ' : '') + '<span class="w">' + esc(R.warn) + '</span>' : '');
  const pill = $('#pill'), cls = R.status ? R.status.toLowerCase() : '';
  pill.className = 'pill' + (cls ? ' ' + cls : '');
  pill.textContent = R.status || '—';
  pill.title = R.status === 'CHECK' ? 'Too close to the limit to call from a photo. Put a real gauge on it.' : '';
  let dv = '';
  if (R.dev != null) dv = R.kind === 'deg' ? (R.dev >= 0 ? '+' : '−') + Math.abs(R.dev).toFixed(1) + '°' : (R.dev >= 0 ? '+' : '−') + fmtU(Math.abs(R.dev));
  $('#dev').textContent = dv ? dv + ' vs target' : '';
  // tolerance strip
  const spc = S.specs[S.mode], strip = $('#strip');
  if (R.dev != null && spc.tol) {
    const U = R.unc || 0, span = Math.max(2 * spc.tol, Math.abs(R.dev) + U) * 1.18;
    const x = v => clamp(50 + v / span * 50, 0, 100);
    strip.hidden = false; strip.className = 'strip ' + cls;
    $('.band', strip).style.left = x(-spc.tol) + '%'; $('.band', strip).style.right = (100 - x(spc.tol)) + '%';
    $('#stripUnc').style.left = x(R.dev - U) + '%'; $('#stripUnc').style.width = (x(R.dev + U) - x(R.dev - U)) + '%';
    $('#stripMk').style.left = x(R.dev) + '%';
  } else strip.hidden = true;
}
function hintText() {
  if (!S.img) return '';
  if (S.sqMode) {
    const n = S.sqPts.length;
    return n < 4 ? `SQUARE UP · tap corner ${n + 1} of 4 of the sheet` : 'SQUARE UP · drag corners to fine-tune, then Square it';
  }
  if (S.scaleMode) {
    const n = S.scalePts.length;
    return n === 0 ? 'SCALE · tap one end of a known length on the rule' : n === 1 ? 'SCALE · tap the other end' : 'SCALE · type the real length below, then Set';
  }
  if (S.autoArm) return 'ONE TAP · tap right at the bend';
  const n = S.pts[S.mode].length;
  switch (S.mode) {
    case 'angle': return ['Tap a point on flange A’s edge, or use One tap', 'Tap a 2nd point on flange A, far from the first', 'Now a point on flange B’s edge', 'One more on flange B, far from the last', 'Drag points to fine-tune · pinch to zoom'][n];
    case 'radius': if (n >= 2 && S.result && S.result.geo && S.result.geo.r * S.view.s < 45) return 'Pinch to zoom in on the radius for accuracy';
      return n < 3 ? `Tap along the inside radius (${n}/3)` : 'Add points or drag to adjust · hold for magnifier';
    case 'hole': if (n >= 2 && S.result && S.result.geo && S.result.geo.r * S.view.s < 45) return 'Pinch to zoom in on the hole for accuracy';
      return n < 3 ? `Tap around the hole edge (${n}/3)` : 'Add points all the way around · drag to adjust';
    case 'length': return ['Tap one end', 'Tap the other end', 'Drag ends to fine-tune'][n];
  }
  return '';
}
function setHint(t) { hintEl.innerHTML = t ? '<span>' + esc(t) + '</span>' : ''; hintEl.hidden = !t; }
function flashHint(t) { setHint(t); hintEl.classList.add('flash'); clearTimeout(flashHint._t); flashHint._t = setTimeout(() => { hintEl.classList.remove('flash'); renderHint(); }, 2400); }
function renderHint() { if (hintEl.classList.contains('flash')) return; setHint(hintText()); }
function renderTools() {
  const sb_ = $('#scaleBtn'), needs = S.mode !== 'angle';
  sb_.classList.toggle('on', S.scaleMode);
  sb_.classList.toggle('set', !!S.pxPerMM && !S.scaleMode);
  sb_.classList.toggle('warn', !S.pxPerMM && !S.scaleMode && needs && !!S.img);
  $('#scaleTxt').textContent = S.scaleMode ? 'Scaling…' : S.pxPerMM ? 'Scale ✓' : 'Scale';
  const sq = $('#squareBtn'); sq.classList.toggle('on', S.sqMode); sq.classList.toggle('set', S.squared && !S.sqMode);
  $('#squareTxt').textContent = S.sqMode ? 'Squaring…' : S.squared ? 'Squared ✓' : 'Square up';
  const au = $('#autoBtn'); au.hidden = S.mode !== 'angle'; au.classList.toggle('on', S.autoArm);
  $('#snapBtn').classList.toggle('on', S.snap);
  $$('#unitBtn span').forEach(s => s.classList.toggle('on', s.dataset.u === S.unit));
  $('#scaleU').textContent = uLbl();
  $('#docBtn').hidden = !S.img;
}
function fillSpec() {
  const spc = S.specs[S.mode], ang = S.mode === 'angle';
  $('#tgtU').textContent = ang ? '°' : uLbl();
  $('#tgt').value = spc.t == null ? '' : ang ? spc.t : roundU(spc.t);
  $('#tol').value = spc.tol == null ? '' : ang ? spc.tol : roundU(spc.tol);
  $('#tgt').placeholder = ang ? '90' : S.unit === 'in' ? '0.250' : '6.35';
  $('#tol').placeholder = ang ? '1' : S.unit === 'in' ? '.010' : '0.25';
}
function update() { $('#fitBtn').hidden = !S.img; S.result = compute(); renderReadout(); renderHint(); renderTools(); draw(); if (hooks.measured) hooks.measured(S.result); }

/* ---------- controls ---------- */
function setMode(mode) {
  if (S.scaleMode) cancelScale();
  if (S.sqMode) cancelSquare();
  S.autoArm = false;
  S.mode = mode;
  $$('#modes button').forEach(x => x.classList.toggle('on', x.dataset.mode === mode));
  fillSpec(); update();
}
$$('#modes button').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
$('#unitBtn').addEventListener('click', () => {
  S.unit = S.unit === 'in' ? 'mm' : 'in'; store.set('unit', S.unit);
  fillSpec(); update(); renderSpring();
  $$('.uL').forEach(e => e.textContent = uLbl());
  if (hooks.unitChanged) hooks.unitChanged();
});
$('#snapBtn').addEventListener('click', () => { S.snap = !S.snap; store.set('snap', S.snap); renderTools(); toast(S.snap ? 'Edge snap on' : 'Edge snap off'); });
$('#undoBtn').addEventListener('click', () => {
  if (S.sqMode) { S.sqPts.pop(); renderSquarePanel(); }
  else if (S.scaleMode) { S.scalePts.pop(); $('#scalePanel').hidden = true; }
  else S.pts[S.mode].pop();
  update();
});
$('#clearBtn').addEventListener('click', () => {
  if (S.sqMode) { S.sqPts = []; renderSquarePanel(); }
  else if (S.scaleMode) { S.scalePts = []; $('#scalePanel').hidden = true; }
  else { S.pts[S.mode] = []; S.autoArm = false; }
  if (S.marks.length && !S.sqMode && !S.scaleMode && !S.pts[S.mode].length) S.marks = [];
  update();
});
$('#autoBtn').addEventListener('click', () => {
  if (!S.img) { toast('Load a photo first'); return; }
  if (S.scaleMode) cancelScale();
  if (S.sqMode) cancelSquare();
  S.autoArm = !S.autoArm;
  if (S.autoArm) S.pts.angle = [];
  update();
});
$('#scaleBtn').addEventListener('click', () => {
  if (!S.img) { toast('Load a photo first'); return; }
  if (S.scaleMode) { cancelScale(); return; }
  if (S.sqMode) cancelSquare();
  S.autoArm = false;
  S.scaleBackup = { pts: S.scalePts.slice(), px: S.pxPerMM, ref: S.scaleRefMM, rel: S.scaleRel };
  S.scaleMode = true; S.scalePts = []; $('#scalePanel').hidden = true; update();
});
function openScalePanel() {
  $('#scalePanel').hidden = false;
  const inp = $('#scaleLen');
  inp.value = S.scaleRefMM ? roundU(S.scaleRefMM) : '';
  setTimeout(() => { try { inp.focus(); } catch (e) {} }, 50);
}
function cancelScale() {
  const b = S.scaleBackup;
  if (b) { S.scalePts = b.pts; S.pxPerMM = b.px; S.scaleRefMM = b.ref; S.scaleRel = b.rel; }
  S.scaleMode = false; S.scaleBackup = null; $('#scalePanel').hidden = true; update();
}
$('#scaleCancel').addEventListener('click', cancelScale);
$('#scaleApply').addEventListener('click', () => {
  const v = num($('#scaleLen').value), P = S.scalePts;
  if (P.length < 2) { toast('Tap both ends first'); return; }
  if (!v || v <= 0) { toast('Enter the real length'); return; }
  const d = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y);
  if (d < 20) { toast('Points too close. Use a longer reference.'); return; }
  setScale(P, fromU(v));
  S.scaleMode = false; S.scaleBackup = null; $('#scalePanel').hidden = true;
  try { document.activeElement && document.activeElement.blur(); } catch (e) {}
  update(); toast('Scale set');
});
$('#scaleLen').addEventListener('keydown', e => { if (e.key === 'Enter') $('#scaleApply').click(); });

/* ---------- Square up: remove camera tilt using a known rectangle ---------- */
const sqCfg = store.get('sq', { ref: 'letter', w: null, h: null }) || { ref: 'letter' };
$('#sqRef').value = SHEETS[sqCfg.ref] || sqCfg.ref === 'custom' ? sqCfg.ref : 'letter';
if (sqCfg.w) $('#sqW').value = roundU(sqCfg.w);
if (sqCfg.h) $('#sqH').value = roundU(sqCfg.h);
function sheetSize() {
  const ref = $('#sqRef').value;
  if (SHEETS[ref]) return { l: SHEETS[ref].l, s: SHEETS[ref].s };
  const a = num($('#sqW').value), b = num($('#sqH').value);
  if (!a || !b || a <= 0 || b <= 0) return null;
  const A = fromU(a), B = fromU(b);
  return { l: Math.max(A, B), s: Math.min(A, B) };
}
function renderSquarePanel() {
  $('#sqCustom').hidden = $('#sqRef').value !== 'custom';
  const n = S.sqPts.length;
  $('#sqMsg').textContent = n < 4 ? `Tap the 4 corners of the sheet (${n}/4).` : 'All 4 corners set. Drag to adjust.';
  $('#sqApply').disabled = n < 4;
}
$('#sqRef').addEventListener('change', () => { renderSquarePanel(); saveSq(); });
['#sqW', '#sqH'].forEach(s => $(s).addEventListener('input', saveSq));
function saveSq() { const z = sheetSize(); store.set('sq', { ref: $('#sqRef').value, w: $('#sqRef').value === 'custom' && z ? z.l : null, h: $('#sqRef').value === 'custom' && z ? z.s : null }); }
$('#squareBtn').addEventListener('click', () => {
  if (!S.img) { toast('Load a photo first'); return; }
  if (S.sqMode) { cancelSquare(); return; }
  if (S.scaleMode) cancelScale();
  S.autoArm = false; S.sqMode = true; S.sqPts = [];
  $('#squarePanel').hidden = false; renderSquarePanel(); update();
});
function cancelSquare() { S.sqMode = false; S.sqPts = []; $('#squarePanel').hidden = true; update(); }
$('#sqCancel').addEventListener('click', cancelSquare);
$('#sqApply').addEventListener('click', () => {
  const z = sheetSize();
  if (!z) { toast('Enter the sheet size'); return; }
  if (S.sqPts.length < 4) return;
  const plan = G.planSquare(S.sqPts, z.l, z.s, S.imgW, S.imgH, 2400);
  if (plan.err) { toast(plan.err, 2600); return; }
  if (plan.keystone > 0.25) { toast('Those corners don’t match that sheet size. Check the reference.', 2800); }
  const btn = $('#sqApply'); btn.disabled = true; btn.textContent = 'Squaring…';
  setTimeout(() => {
    try {
      const src = S.imgCtx.getImageData(0, 0, S.imgW, S.imgH);
      const out = document.createElement('canvas'); out.width = plan.outW; out.height = plan.outH;
      const og = out.getContext('2d'), od = og.createImageData(plan.outW, plan.outH);
      G.warpInto(src.data, S.imgW, S.imgH, od.data, plan.outW, plan.outH, plan.Hinv);
      og.putImageData(od, 0, 0);
      // corner tap error, as a fraction of the sheet, feeds the trust meter
      const eAvg = S.sqPts.reduce((s, p) => s + (p.e || 1.5), 0) / 4;
      const q = plan.q, longPx = Math.max(...q.map((p, i) => Math.hypot(q[(i + 1) % 4].x - p.x, q[(i + 1) % 4].y - p.y)));
      setImage(out);
      const d = plan.dst, long = plan.wMM >= plan.hMM ? [d[0], d[1]] : [d[0], d[3]];
      setScale(long.map(p => ({ x: p.x, y: p.y, e: 0.6 })), Math.max(plan.wMM, plan.hMM));
      S.scaleRel = Math.max(0.0015, 1.4 * eAvg / longPx);
      S.squared = true;
      update();
      toast('Squared up. Tilt removed and scale set.', 2400);
    } catch (e) { toast('Couldn’t square this photo'); }
    btn.textContent = 'Square it';
  }, 30);
});

/* ---------- spec inputs ---------- */
function specInput(field) {
  return () => {
    const v = num($('#' + field).value), key = field === 'tgt' ? 't' : 'tol';
    const val = v == null ? null : key === 'tol' ? Math.abs(v) : v;
    S.specs[S.mode][key] = val == null ? null : S.mode === 'angle' ? val : fromU(val);
    store.set('specs', S.specs);
    S.result = compute(); renderReadout();
  };
}
$('#tgt').addEventListener('input', specInput('tgt'));
$('#tol').addEventListener('input', specInput('tol'));
function setSpec(mode, t, tol) {
  S.specs[mode] = { t: t == null ? null : t, tol: tol == null ? null : Math.abs(tol) };
  store.set('specs', S.specs);
  if (mode === S.mode) { fillSpec(); S.result = compute(); renderReadout(); }
}

/* ---------- saving checks ---------- */
function makeThumb(w) {
  try {
    w = w || 360; const h = Math.round(w * cv.height / cv.width) || 240;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.fillStyle = '#050c1a'; g.fillRect(0, 0, w, h);
    g.drawImage(cv, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.62);
  } catch (e) { return ''; }
}
function persistLog() {
  if (log.length > 150) log.length = 150;
  if (store.set('log', log)) return true;
  for (let i = log.length - 1; i >= 0; i--) { if (log[i].thumb) { log[i].thumb = ''; if (store.set('log', log)) return true; } }
  return false;
}
$('#saveBtn').addEventListener('click', () => {
  const R = S.result;
  if (!R || R.value == null) { toast('Nothing measured yet'); return; }
  const spc = S.specs[S.mode];
  const rec = { id: Date.now(), t: Date.now(), mode: S.mode, value: R.value, kind: R.kind, unc: R.unc, target: spc.t, tol: spc.tol, status: R.status, part: $('#note').value.trim(), squared: S.squared, thumb: makeThumb() };
  log.unshift(rec);
  const ok = persistLog();
  if (hooks.saved && hooks.saved(rec)) return; // job mode takes over the message and moves on
  toast(ok ? (R.status ? 'Saved · ' + R.status : 'Saved') : 'Phone storage full');
});

/* ---------- formatting for log ---------- */
function fmtVal(v, kind) {
  if (v == null) return '';
  if (kind === 'deg') return v.toFixed(1) + '°';
  if (kind === 'px') return v.toFixed(1) + ' px';
  return fmtU(v) + ' ' + uLbl();
}
const fmtUnc = (u, kind) => u == null ? '' : kind === 'deg' ? '±' + u.toFixed(2) + '°' : kind === 'px' ? '±' + u.toFixed(1) + 'px' : '±' + fmtU(u);
const pillCls = s => s === 'PASS' ? 'pass' : s === 'OUT' ? 'out' : s === 'CHECK' ? 'check' : '';
const X_ICON = '<svg viewBox="0 0 24 24"><use href="#i-x"/></svg>';
function renderLog() {
  const el = $('#logList');
  if (!log.length) { el.innerHTML = '<p class="small">No saved checks yet. Measure something and tap Save.</p>'; return; }
  el.innerHTML = log.map(r => {
    const d = new Date(r.t), ds = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const spec = r.target != null && r.kind !== 'px' ? ` · spec ${fmtVal(r.target, r.kind)}${r.tol != null ? ' ±' + (r.kind === 'deg' ? r.tol + '°' : fmtU(r.tol)) : ''}` : '';
    const st = r.status ? `<span class="mini ${pillCls(r.status)}">${r.status}</span>` : '';
    return `<div class="logrow" data-id="${r.id}">${r.thumb ? `<img alt="" src="${r.thumb}">` : ''}
      <div class="meta"><div class="m">${esc(MODES[r.mode] ? MODES[r.mode].label : r.mode)} · ${esc(ds)}</div>
      <div class="v">${esc(fmtVal(r.value, r.kind))} ${st}</div>
      <div class="p">${esc(r.part || '—')}${esc(spec)}${r.unc != null ? ' · photo ' + esc(fmtUnc(r.unc, r.kind)) : ''}</div></div>
      <button class="xbtn" data-del="${r.id}" aria-label="Delete">${X_ICON}</button></div>`;
  }).join('');
}
$('#logList').addEventListener('click', e => {
  const del = e.target.closest('[data-del]');
  if (del) { log = log.filter(r => String(r.id) !== del.dataset.del); persistLog(); renderLog(); return; }
  const row = e.target.closest('.logrow'); if (row) row.classList.toggle('big');
});
let wipeArmed = 0;
$('#wipeBtn').addEventListener('click', () => {
  const b = $('#wipeBtn');
  if (Date.now() - wipeArmed < 3000) { log = []; persistLog(); renderLog(); b.textContent = 'Clear all'; wipeArmed = 0; toast('Log cleared'); return; }
  wipeArmed = Date.now(); b.textContent = 'Tap again to clear';
  setTimeout(() => { if (Date.now() - wipeArmed >= 2900) b.textContent = 'Clear all'; }, 3000);
});
function csvOf(rows) { return rows.map(r => r.map(c => /[",\n]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : c).join(',')).join('\n'); }
function download(name, text, type) {
  try {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/csv' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return true;
  } catch (e) { return false; }
}
const csvNum = (v, k) => v == null ? '' : k === 'deg' ? v.toFixed(2) : k === 'px' ? v.toFixed(1) : S.unit === 'in' ? (v / MM).toFixed(4) : v.toFixed(3);
$('#csvBtn').addEventListener('click', () => {
  const rows = [['date', 'part', 'check', 'value', 'unit', 'photo_uncertainty', 'target', 'tol', 'result']];
  for (const r of log) rows.push([new Date(r.t).toISOString(), r.part || '', MODES[r.mode] ? MODES[r.mode].label : r.mode, csvNum(r.value, r.kind), r.kind === 'deg' ? 'deg' : r.kind === 'px' ? 'px' : S.unit, csvNum(r.unc, r.kind), r.kind === 'px' ? '' : csvNum(r.target, r.kind), r.kind === 'px' ? '' : csvNum(r.tol, r.kind), r.status || '']);
  const csv = csvOf(rows);
  download('scribe-checks.csv', csv);
  $('#csvText').value = csv; $('#csvWrap').hidden = false;
});
$('#csvClose').addEventListener('click', () => { $('#csvWrap').hidden = true; });
$('#copyBtn').addEventListener('click', () => {
  const t = $('#csvText');
  const done = () => toast('Copied');
  try { navigator.clipboard.writeText(t.value).then(done, () => { t.select(); document.execCommand('copy'); done(); }); }
  catch (e) { try { t.select(); document.execCommand('copy'); done(); } catch (_) { toast('Select and copy manually'); } }
});

/* ---------- springback ---------- */
const MATS = Object.keys(G.MAT);
const lastMat = store.get('sbLast', {}) || {};
$('#sbMat').innerHTML = MATS.map(m => `<option>${esc(m)}</option>`).join('') + '<option value="__other">Other…</option>';
if (lastMat.mat) { if (MATS.includes(lastMat.mat)) $('#sbMat').value = lastMat.mat; else { $('#sbMat').value = '__other'; $('#sbOther').value = lastMat.mat; $('#sbOtherWrap').hidden = false; } }
const matName = () => $('#sbMat').value === '__other' ? $('#sbOther').value.trim() : $('#sbMat').value;
const thkMM = () => { const v = num($('#sbThk').value); return v && v > 0 ? fromU(v) : null; };
const radMM = () => { const v = num($('#sbRad').value); return v && v > 0 ? fromU(v) : null; };
if (lastMat.thk) $('#sbThk').value = roundU(lastMat.thk);
if (lastMat.rad) $('#sbRad').value = roundU(lastMat.rad);
if (lastMat.tool) $('#sbTool').value = lastMat.tool;
$('#sbMat').addEventListener('change', () => { $('#sbOtherWrap').hidden = $('#sbMat').value !== '__other'; renderSpring(); rememberMat(); });
['#sbOther', '#sbThk', '#sbRad', '#prWant'].forEach(s => $(s).addEventListener('input', () => { renderPredict(); rememberMat(); }));
function rememberMat() { store.set('sbLast', { mat: matName(), thk: thkMM(), rad: radMM(), tool: $('#sbTool').value.trim() }); }
$('#sbUseLast').addEventListener('click', () => {
  if (S.lastAngle == null) { toast('Measure an angle first'); return; }
  $('#sbMeas').value = S.lastAngle.toFixed(1);
});
$('#sbAdd').addEventListener('click', () => {
  const mat = matName(), thk = thkMM(), prog = num($('#sbProg').value), meas = num($('#sbMeas').value);
  if (!mat) { toast('Enter a material'); return; }
  if (!thk) { toast('Enter thickness'); return; }
  if (prog == null || meas == null) { toast('Enter programmed and measured angles'); return; }
  const tool = $('#sbTool').value.trim();
  sb.unshift({ id: Date.now(), t: Date.now(), mat, thk, rad: radMM(), tool, prog, meas });
  store.set('sb', sb); rememberMat();
  $('#sbMeas').value = ''; toast(`Logged · springback ${(meas - prog >= 0 ? '+' : '−') + Math.abs(meas - prog).toFixed(1)}°`);
  renderSpring();
});
const gkey = (mat, thk) => mat.toLowerCase() + '|' + thk.toFixed(2);
function groups() {
  const map = new Map();
  for (const e of sb) {
    const k = gkey(e.mat, e.thk);
    if (!map.has(k)) map.set(k, { mat: e.mat, thk: e.thk, items: [] });
    map.get(k).items.push(e);
  }
  for (const g of map.values()) {
    const v = g.items.map(e => e.meas - e.prog);
    g.avg = v.reduce((a, b) => a + b, 0) / v.length; g.min = Math.min(...v); g.max = Math.max(...v);
  }
  return [...map.values()];
}
const sgn = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1) + '°';
// Physics first, your own bends take over as they come in.
function springPlan(mat, thk, rad, want) {
  const g = groups().find(x => gkey(x.mat, x.thk) === gkey(mat, thk));
  const lk = g ? G.logK(g.items) : null;
  const ph = rad ? G.physK(mat, thk, rad) : null;
  const pK = ph && ph.K ? ph.K : null;
  let K = null, w = 0, src = '';
  if (lk && pK) { w = lk.n / (lk.n + 2); K = w * lk.K + (1 - w) * pK; src = 'blend'; }
  else if (lk) { K = lk.K; w = 1; src = 'log'; }
  else if (pK) { K = pK; src = 'physics'; }
  const prog = K ? G.programFor(want, K) : null;
  return { g, lk, ph, pK, K, w, src, prog, form: rad && G.MAT[mat] ? G.formRadius(mat, thk, rad) : null };
}
function renderPredict() {
  const out = $('#prOut'), mat = matName(), thk = thkMM(), rad = radMM(), want = num($('#prWant').value);
  if (!mat || !thk) { out.innerHTML = '<p class="small">Pick a material and thickness above.</p>'; return; }
  if (want == null || want <= 0 || want >= 180) { out.innerHTML = '<p class="small">Enter the included angle you want, between 0 and 180.</p>'; return; }
  const p = springPlan(mat, thk, rad, want);
  if (!p.K) {
    out.innerHTML = `<p class="small">${G.MAT[mat] ? 'Add the inside radius for a physics first guess, or ' : 'No physics data for this material. '}log a test bend below and Scribe will learn it.</p>`;
    return;
  }
  const n = p.lk ? p.lk.n : 0, sbDeg = p.prog != null ? want - p.prog : 0;
  const bigR = !(p.prog > 0) || p.K < 0.6;
  const main = bigR ? `<div class="pr-main"><b>—</b><span>Radius this big mostly springs open. Use the form radius below and check with a template.</span></div>`
    : `<div class="pr-main"><b>${p.prog.toFixed(1)}°</b><span>program this to get ${want.toFixed(1)}° included<br>expect it to open ${sgn(sbDeg).replace('+', '')}</span></div>`;
  const phTxt = p.pK ? `<strong>${G.programFor(want, p.pK).toFixed(1)}°</strong><em>from ${esc(mat)} strength and the radius. Tight air bends often spring more.</em>` : '<strong>—</strong><em>add the inside radius</em>';
  const lgTxt = p.lk ? `<strong>${G.programFor(want, p.lk.K).toFixed(1)}°</strong><em>${n} bend${n > 1 ? 's' : ''} logged${n < 3 ? ', log a few more' : ''}</em>` : '<strong>—</strong><em>no bends logged at this thickness</em>';
  const form = p.form && rad && Math.abs(p.form - rad) / rad > 0.01 ? `<p class="small">To end at R ${fmtU(rad)} ${uLbl()}, form to about <b style="color:var(--steel)">R ${fmtU(p.form)} ${uLbl()}</b>. It relaxes open after release.</p>` : '';
  out.innerHTML = main + `<div class="pr-src"><div><small>Physics</small>${phTxt}</div><div><small>Your bends</small>${lgTxt}</div></div>
    <div class="wbar" title="How much your own bends count"><i style="width:${Math.round(p.w * 100)}%"></i></div>
    <p class="small">${p.src === 'physics' ? 'First guess only. Log one test bend and Scribe starts learning your brake.' : p.src === 'blend' ? `Your bends count ${Math.round(p.w * 100)}%, physics the rest. The more you log, the more it trusts your brake.` : 'From your logged bends.'}</p>` + form;
}
function renderSpring() {
  $$('.uL').forEach(e => e.textContent = uLbl());
  $('#sbUseLast').textContent = S.lastAngle != null ? `Use photo angle (${S.lastAngle.toFixed(1)}°)` : 'Use photo angle';
  renderPredict();
  const el = $('#sbTable'), gs = groups();
  if (!gs.length) { el.innerHTML = '<p class="small">No bends logged yet. Your springback history builds up here, grouped by material and thickness.</p>'; return; }
  el.innerHTML = gs.map(g => `<div class="grp"><div class="grp-h"><b>${esc(g.mat)} · ${fmtU(g.thk)} ${uLbl()}</b><span>${sgn(g.avg)} avg · ${g.items.length}</span></div>` +
    g.items.map(e => `<div class="row"><div class="grow">${e.prog.toFixed(1)}° → ${e.meas.toFixed(1)}° <span class="muted">${esc(e.tool || '')}${e.rad ? ' R' + fmtU(e.rad) : ''}</span></div><div>${sgn(e.meas - e.prog)}</div><button class="xbtn" data-sbdel="${e.id}" aria-label="Delete">${X_ICON}</button></div>`).join('') + '</div>').join('');
}
$('#sbTable').addEventListener('click', e => {
  const b = e.target.closest('[data-sbdel]'); if (!b) return;
  sb = sb.filter(x => String(x.id) !== b.dataset.sbdel); store.set('sb', sb); renderSpring();
});

/* ---------- navigation ---------- */
function go(id) {
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === 'scr-' + id));
  $$('#nav button').forEach(x => x.classList.toggle('on', x.dataset.scr === id));
  if (id === 'measure') requestAnimationFrame(resize);
  if (id === 'log') renderLog();
  if (id === 'spring') renderSpring();
  if (hooks.screen) hooks.screen(id);
}
$$('#nav button').forEach(b => b.addEventListener('click', () => go(b.dataset.scr)));

/* ---------- shared with ai.js and job.js ---------- */
window.Scribe = {
  S, G, hooks, store, esc, num, $, $$, MM, MODES, toast, openSheet, closeSheet, go, setMode, setSpec, update, draw, fit,
  fmtU, toU, fromU, roundU, uLbl, fmtVal, fmtUnc, pillCls, csvOf, download, csvNum, makeThumb, matName, thkMM, flashHint,
  photo(max, q) { // current photo as a JPEG data URL for AI
    if (!S.img) return null;
    const k = Math.min(1, (max || 1280) / Math.max(S.imgW, S.imgH));
    const c = document.createElement('canvas'); c.width = Math.round(S.imgW * k); c.height = Math.round(S.imgH * k);
    c.getContext('2d').drawImage(S.img, 0, 0, c.width, c.height);
    return { url: c.toDataURL('image/jpeg', q || 0.82), k };
  },
  setMarks(m) { S.marks = m || []; draw(); },
  pickImage(input) { return new Promise(res => { const inp = $(input); const on = () => { inp.removeEventListener('change', on); const f = inp.files && inp.files[0]; try { inp.value = ''; } catch (e) {} res(f || null); }; inp.addEventListener('change', on); try { inp.click(); } catch (e) { res(null); } }); },
};

$('#fitBtn').hidden = true; $('#docBtn').hidden = true;
fillSpec(); renderTools(); renderHint(); S.result = compute(); renderReadout();
$$('.uL').forEach(e => e.textContent = uLbl());
requestAnimationFrame(resize);
})();
