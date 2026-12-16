/* Scribe Job mode: a check plan for one part (from the AI print reader or typed in),
   guided checks on the Measure screen, and a printable report. */
(() => {
'use strict';
const SC = window.Scribe, { S, store, esc, $, toast, openSheet, closeSheet } = SC;
let jobs = store.get('jobs', []); if (!Array.isArray(jobs)) jobs = [];
let activeId = store.get('jobActive', null);
const active = () => jobs.find(j => j.id === activeId) || null;
const KINDS = [['angle', 'Angle'], ['radius', 'Radius'], ['hole', 'Hole Ø'], ['length', 'Length'], ['note', 'Visual / note']];
const kindName = k => (KINDS.find(x => x[0] === k) || [k, k])[1];
const uid = () => Math.random().toString(36).slice(2, 9);
const ICO = id => `<svg viewBox="0 0 24 24"><use href="#${id}"/></svg>`;

function persist() {
  if (jobs.length > 30) jobs.length = 30;
  if (store.set('jobs', jobs)) return true;
  for (let i = jobs.length - 1; i >= 0; i--) for (const c of jobs[i].checks) if (c.result && c.result.thumb) { c.result.thumb = ''; if (store.set('jobs', jobs)) return true; }
  return false;
}
function setActive(id) { activeId = id; store.set('jobActive', id); }

/* ---------- formatting ---------- */
const specTxt = c => {
  if (c.kind === 'note') return 'visual';
  if (c.target == null) return '—';
  const t = c.kind === 'angle' ? c.target.toFixed(1) + '°' : SC.fmtU(c.target) + ' ' + SC.uLbl();
  const tol = c.tol == null ? '' : c.kind === 'angle' ? ' ±' + (+c.tol.toFixed(2)) + '°' : ' ±' + SC.fmtU(c.tol);
  return t + tol;
};
const resTxt = r => !r ? '' : r.note ? (r.status === 'PASS' ? 'OK' : 'Not OK') : SC.fmtVal(r.value, r.kind);
const counts = j => {
  const c = { PASS: 0, OUT: 0, CHECK: 0, left: 0 };
  for (const k of j.checks) { if (!k.result) c.left++; else if (c[k.result.status] != null) c[k.result.status]++; else c.left++; }
  return c;
};

/* ---------- Job screen ---------- */
function render() {
  const el = $('#jobScroll'), j = active();
  let html = `<header class="sh"><span class="kick">Job</span><h1>${j ? esc(j.part || 'Untitled part') + (j.rev ? ' <span class="small">rev ' + esc(j.rev) + '</span>' : '') : 'Check a part to its print'}</h1></header>`;
  if (!j) {
    html += `<div class="jobhero"><h2>Turn a print into a checklist</h2>
      <p>Snap the drawing and the AI lists every bend, radius, hole and length with its tolerance. Then Scribe walks you through each check and builds the report.</p>
      <div class="bar"><button class="btn ai" type="button" id="jbRead">${ICO('i-print')}Read the print</button><button class="btn" type="button" id="jbHand">${ICO('i-plus')}Plan by hand</button></div></div>`;
    const past = jobs.filter(x => x.id !== activeId);
    if (past.length) {
      html += `<div class="grp joblist"><div class="grp-h"><b>Earlier jobs</b><span>${past.length}</span></div>` + past.map(x => {
        const c = counts(x), d = new Date(x.t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        return `<div class="row" data-open="${x.id}"><div class="grow">${esc(x.part || 'Untitled')} <span class="muted">${esc(d)} · ${x.checks.length} checks</span></div>
          <div>${c.OUT ? `<span class="mini out">${c.OUT} OUT</span>` : c.CHECK ? `<span class="mini check">${c.CHECK} CHECK</span>` : c.left ? `<span class="muted">${c.left} left</span>` : '<span class="mini pass">PASS</span>'}</div></div>`;
      }).join('') + '</div>';
    } else html += '<p class="small">Jobs stay on this phone. Each one keeps its photos and results so you can print the report later.</p>';
    el.innerHTML = html;
    $('#jbRead').addEventListener('click', startRead);
    $('#jbHand').addEventListener('click', () => editJob(null));
    return;
  }
  const c = counts(j);
  html += `<div class="jobmeta">${j.material ? `<span class="tag">${esc(j.material)}</span>` : ''}${j.thickness ? `<span class="tag">${SC.fmtU(j.thickness)} ${SC.uLbl()} thick</span>` : ''}<span class="tag">${j.source === 'ai' ? 'read by AI' : 'typed in'}</span><span class="tag">${esc(new Date(j.t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}</span></div>`;
  html += `<div class="summary"><div class="p"><b>${c.PASS}</b><small>Pass</small></div><div class="o"><b>${c.OUT}</b><small>Out</small></div><div class="c"><b>${c.CHECK}</b><small>Check</small></div><div><b>${c.left}</b><small>Left</small></div></div>`;
  if (j.source === 'ai') html += `<div class="card warn"><p><b>Check the targets against the print.</b> The AI read them from a photo and can misread a number.${j.unreadable && j.unreadable.length ? ' It couldn’t read: ' + esc(j.unreadable.join('; ')) + '.' : ''}${j.general ? ' Title block: ' + esc(j.general) + '.' : ''}</p></div>`;
  html += '<div class="checks">' + j.checks.map((k, i) => {
    const r = k.result, st = r && r.status ? `<span class="mini ${SC.pillCls(r.status)}">${r.note ? (r.status === 'PASS' ? 'OK' : 'NOT OK') : r.status}</span>` : '';
    return `<div class="ck${r ? ' done' : ''}${k.kind === 'note' ? ' note' : ''}" role="button" tabindex="0" data-ck="${k.id}">
      <span class="n">${i + 1}</span>
      <div class="b"><div class="t">${esc(k.label || kindName(k.kind))}</div><div class="s">${esc(kindName(k.kind))} · ${esc(specTxt(k))}${k.where ? ' · ' + esc(k.where) : ''}${k.fromGeneral ? ' · general tol' : ''}</div></div>
      <div class="r">${st}<span>${esc(resTxt(r))}</span></div>
      <button class="edit" type="button" data-edit="${k.id}" aria-label="Edit check">${ICO('i-rule')}</button></div>`;
  }).join('') + '</div>';
  if (!j.checks.length) html += '<p class="small">No checks yet. Add the first one.</p>';
  html += `<div class="bar"><button class="btn sm" type="button" id="jbAdd">${ICO('i-plus')}Add check</button><button class="btn sm" type="button" id="jbEditJob">Part details</button></div>
    <div class="bar"><button class="btn primary" type="button" id="jbReport">${ICO('i-print')}Report</button><button class="btn" type="button" id="jbCsv">CSV</button></div>
    <div class="bar"><button class="btn sm ghost" type="button" id="jbClose">Close job</button><button class="btn sm danger" type="button" id="jbDel">Delete job</button></div>`;
  el.innerHTML = html;
  el.querySelectorAll('[data-ck]').forEach(row => row.addEventListener('click', e => {
    if (e.target.closest('[data-edit]')) return;
    startCheck(row.dataset.ck);
  }));
  el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => editCheck(b.dataset.edit)));
  $('#jbAdd').addEventListener('click', () => editCheck(null));
  $('#jbEditJob').addEventListener('click', () => editJob(j));
  $('#jbReport').addEventListener('click', () => report(j));
  $('#jbCsv').addEventListener('click', () => csv(j));
  $('#jbClose').addEventListener('click', () => { leaveCheck(); setActive(null); render(); toast('Job closed. It stays under Earlier jobs.'); });
  let armed = 0;
  $('#jbDel').addEventListener('click', e => {
    if (Date.now() - armed < 3000) { leaveCheck(); jobs = jobs.filter(x => x.id !== j.id); setActive(null); persist(); render(); toast('Job deleted'); return; }
    armed = Date.now(); e.target.textContent = 'Tap again to delete';
  });
}
$('#jobScroll').addEventListener('click', e => {
  const o = e.target.closest('[data-open]'); if (!o) return;
  setActive(o.dataset.open); render();
});

/* ---------- editing ---------- */
function editJob(j) {
  const isNew = !j;
  const html = `<span class="kick">${isNew ? 'New job' : 'Part details'}</span><h2>${isNew ? 'Which part?' : 'Edit part details'}</h2>
    <label class="fl"><span>Part number or name</span><input id="ejPart" type="text" value="${esc(j ? j.part : '')}" placeholder="e.g. 4471-203"></label>
    <div class="g2"><label class="fl"><span>Rev</span><input id="ejRev" type="text" value="${esc(j ? j.rev : '')}"></label>
    <label class="fl"><span>Thickness (<em>${SC.uLbl()}</em>)</span><input id="ejThk" type="number" inputmode="decimal" step="any" value="${j && j.thickness ? SC.roundU(j.thickness) : ''}"></label></div>
    <label class="fl"><span>Material</span><input id="ejMat" type="text" value="${esc(j ? j.material : '')}" placeholder="e.g. 5052-H32"></label>
    <div class="bar"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="ejSave">${isNew ? 'Start job' : 'Save'}</button></div>`;
  const body = openSheet(html);
  body.querySelector('#ejSave').addEventListener('click', () => {
    const t = SC.num(body.querySelector('#ejThk').value);
    const data = { part: body.querySelector('#ejPart').value.trim(), rev: body.querySelector('#ejRev').value.trim(), material: body.querySelector('#ejMat').value.trim(), thickness: t && t > 0 ? SC.fromU(t) : null };
    if (isNew) { const nj = Object.assign({ id: uid(), t: Date.now(), source: 'hand', checks: [] }, data); jobs.unshift(nj); setActive(nj.id); }
    else Object.assign(j, data);
    persist(); closeSheet(); render();
    if (isNew) setTimeout(() => editCheck(null), 120);
  });
}
function editCheck(id) {
  const j = active(); if (!j) return;
  const c = id ? j.checks.find(x => x.id === id) : null;
  const k = c ? c.kind : 'angle';
  const tv = (cc, f) => cc == null || cc[f] == null ? '' : cc.kind === 'angle' ? +cc[f].toFixed(3) : SC.roundU(cc[f]);
  const html = `<span class="kick">${c ? 'Edit check' : 'Add a check'}</span><h2>${c ? esc(c.label || kindName(c.kind)) : 'What to check'}</h2>
    <div class="g2"><label class="fl"><span>Type</span><select id="ecKind">${KINDS.map(([v, l]) => `<option value="${v}"${v === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="fl"><span>Name</span><input id="ecLabel" type="text" value="${esc(c ? c.label : '')}" placeholder="e.g. Flange A bend"></label></div>
    <div class="g2" id="ecNums"><label class="fl"><span>Target <em id="ecU"></em></span><input id="ecT" type="number" inputmode="decimal" step="any" value="${tv(c, 'target')}"></label>
    <label class="fl"><span>± Tol</span><input id="ecTol" type="number" inputmode="decimal" step="any" value="${tv(c, 'tol')}"></label></div>
    <label class="fl"><span>Where on the part <em>(optional)</em></span><input id="ecWhere" type="text" value="${esc(c ? c.where : '')}"></label>
    ${c && c.result ? '<p class="small">This check already has a result. Changing the target re-grades it.</p>' : ''}
    <div class="bar">${c ? '<button class="btn danger" type="button" id="ecDel">Remove</button>' : '<button class="btn" type="button" data-close>Cancel</button>'}<button class="btn primary" type="button" id="ecSave">Save</button></div>`;
  const body = openSheet(html), q = s => body.querySelector(s);
  const paintU = () => { const kk = q('#ecKind').value; q('#ecU').textContent = kk === 'angle' ? '(° included)' : '(' + SC.uLbl() + ')'; q('#ecNums').hidden = kk === 'note'; };
  q('#ecKind').addEventListener('change', paintU); paintU();
  q('#ecSave').addEventListener('click', () => {
    const kind = q('#ecKind').value, t = SC.num(q('#ecT').value), tol = SC.num(q('#ecTol').value);
    if (kind !== 'note' && t == null) { toast('Enter the target'); return; }
    const conv = v => v == null ? null : kind === 'angle' ? v : SC.fromU(v);
    const data = { kind, label: q('#ecLabel').value.trim() || kindName(kind), target: kind === 'note' ? null : conv(t), tol: kind === 'note' ? null : conv(tol == null ? null : Math.abs(tol)), where: q('#ecWhere').value.trim() };
    if (c) { const kindChanged = c.kind !== kind; Object.assign(c, data); if (kindChanged) c.result = null; else regrade(c); }
    else j.checks.push(Object.assign({ id: uid(), result: null }, data));
    persist(); closeSheet(); render();
  });
  if (c) q('#ecDel').addEventListener('click', () => { j.checks = j.checks.filter(x => x.id !== c.id); persist(); closeSheet(); render(); });
}
function regrade(c) {
  const r = c.result; if (!r || r.note || r.value == null || c.target == null) return;
  r.status = SC.G.verdict(r.value - c.target, c.tol, r.unc);
}

/* ---------- Read the print (AI) ---------- */
async function startRead() {
  if (!SC.ai) { toast('AI helpers didn’t load'); return; }
  if (!SC.ai.hasKey()) {
    const b = SC.ai.box('Read the print');
    openSheet('<span class="kick">Read the print</span><h2>Needs your AI key</h2>').append(b.el);
    b.fail(Object.assign(new Error('Read the print uses your OpenRouter key. Add it under More. A print usually costs a cent or two. You can still plan a job by hand.'), { kind: 'nokey' }));
    return;
  }
  if (!(await SC.ai.printWarning())) return;
  const file = await SC.pickImage('#inPrint');
  if (!file) return;
  const body = openSheet('<span class="kick">Read the print</span><h2>Reading the drawing</h2>');
  const b = SC.ai.box('Read the print'); body.append(b.el); b.think('Finding bends, radii, holes and tolerances…');
  try {
    const { plan, cost, cached } = await SC.ai.readPrint(file);
    b.cost(cost, cached);
    reviewPlan(plan, b);
  } catch (e) { b.fail(e); }
}
function reviewPlan(plan, b) {
  const meas = plan.checks.filter(c => c.kind !== 'note').length, notes = plan.checks.length - meas;
  b.bd.innerHTML = `<p><b style="color:var(--steel)">${esc(plan.part || 'Part')}</b>${plan.rev ? ' rev ' + esc(plan.rev) : ''}${plan.material ? ' · ' + esc(plan.material) : ''}${plan.thickness ? ' · ' + SC.fmtU(plan.thickness) + ' ' + SC.uLbl() + ' thick' : ''}</p>
    <p>${meas} check${meas === 1 ? '' : 's'} to measure${notes ? ` and ${notes} to look at` : ''}. Read with ${esc(plan.confidence)} confidence.</p>
    <ul>${plan.checks.map(c => `<li><b>${esc(c.label)}</b> · ${esc(specTxt(c))}${c.where ? ' · ' + esc(c.where) : ''}${c.fromGeneral ? ' · general tol' : ''}</li>`).join('')}</ul>
    ${plan.unreadable.length ? `<p class="small">Couldn’t read: ${esc(plan.unreadable.join('; '))}</p>` : ''}
    <p class="small">Check each target against the print. You can edit any of them after you start.</p>
    <div class="bar"><button class="btn" type="button" data-close>Discard</button><button class="btn primary" type="button" id="rpStart">Start this job</button></div>`;
  b.bd.querySelector('#rpStart').addEventListener('click', () => {
    const nj = { id: uid(), t: Date.now(), source: 'ai', part: plan.part, rev: plan.rev, material: plan.material, thickness: plan.thickness, general: plan.general, unreadable: plan.unreadable,
      checks: plan.checks.map(c => ({ id: c.id || uid(), kind: c.kind, label: c.label, target: c.target, tol: c.tol, where: c.where, fromGeneral: c.fromGeneral, result: null })) };
    jobs.unshift(nj); setActive(nj.id); persist(); closeSheet(); render();
    toast('Job ready. Tap a check to measure it.', 2400);
  });
}

/* ---------- guided checks on the Measure screen ---------- */
function startCheck(id) {
  const j = active(); if (!j) return;
  const c = j.checks.find(x => x.id === id); if (!c) return;
  if (c.kind === 'note') { noteSheet(j, c); return; }
  S.job = { jobId: j.id, checkId: c.id };
  SC.setMode(c.kind);
  S.pts[c.kind] = [];
  SC.setSpec(c.kind, c.target, c.tol);
  const note = $('#note'); note.value = [j.part, c.label].filter(Boolean).join(' · ');
  SC.go('measure'); SC.update(); paintBar();
}
function noteSheet(j, c) {
  const html = `<span class="kick">Visual check</span><h2>${esc(c.label)}</h2>${c.where ? `<p class="lede">${esc(c.where)}</p>` : ''}
    <div class="bar"><button class="btn danger" type="button" data-v="OUT">Not OK</button><button class="btn primary" type="button" data-v="PASS">OK</button></div>
    ${c.result ? '<div class="bar"><button class="btn sm ghost" type="button" data-v="clear">Clear result</button></div>' : ''}`;
  const body = openSheet(html);
  body.addEventListener('click', e => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    c.result = b.dataset.v === 'clear' ? null : { note: true, status: b.dataset.v, t: Date.now() };
    persist(); closeSheet(); render();
  });
}
function nextOpen(j, after) {
  const i = j.checks.findIndex(x => x.id === after);
  const order = j.checks.slice(i + 1).concat(j.checks.slice(0, i + 1));
  return order.find(x => !x.result && x.kind !== 'note' && x.id !== after) || null;
}
function paintBar() {
  const bar = $('#jobBar'), j = active();
  if (!S.job || !j || S.job.jobId !== j.id) { bar.hidden = true; $('#topSub').textContent = 'photo gauge'; return; }
  const i = j.checks.findIndex(x => x.id === S.job.checkId), c = j.checks[i];
  if (!c) { bar.hidden = true; return; }
  bar.hidden = false;
  $('#jbCount').textContent = `Check ${i + 1} of ${j.checks.length} · ${specTxt(c)}`;
  $('#jbLabel').textContent = c.label || kindName(c.kind);
  $('#topSub').textContent = j.part || 'job';
}
function leaveCheck() { S.job = null; paintBar(); }
$('#jbExit').addEventListener('click', () => { leaveCheck(); SC.go('job'); });
$('#jbSkip').addEventListener('click', () => {
  const j = active(); if (!j || !S.job) return;
  const n = nextOpen(j, S.job.checkId);
  if (n) startCheck(n.id); else { leaveCheck(); SC.go('job'); toast('No other open checks'); }
});

SC.hooks.saved = rec => {
  const j = active(); if (!S.job || !j || S.job.jobId !== j.id) return false;
  const c = j.checks.find(x => x.id === S.job.checkId); if (!c) return false;
  if (rec.mode !== c.kind) { toast(`This check is a ${kindName(c.kind)} check`); return true; }
  c.result = { value: rec.value, kind: rec.kind, unc: rec.unc, status: rec.status, t: rec.t, squared: rec.squared, thumb: SC.makeThumb(260) };
  persist();
  const n = nextOpen(j, c.id);
  if (n) { toast(`${rec.status || 'Saved'} · next: ${n.label}`, 2200); startCheck(n.id); }
  else { leaveCheck(); SC.go('job'); toast(`${rec.status || 'Saved'} · all checks done`, 2400); }
  return true;
};
const prevScreen = SC.hooks.screen;
SC.hooks.screen = id => { if (prevScreen) prevScreen(id); if (id === 'job') render(); if (id !== 'measure' && id !== 'job') paintBar(); };
const prevUnit = SC.hooks.unitChanged;
SC.hooks.unitChanged = () => { if (prevUnit) prevUnit(); paintBar(); if ($('#scr-job').classList.contains('active')) render(); };

/* ---------- report and CSV ---------- */
function report(j) {
  let el = document.getElementById('report');
  if (!el) { el = document.createElement('div'); el.id = 'report'; document.body.append(el); }
  const c = counts(j), d = new Date();
  el.innerHTML = `<h1>${esc(j.part || 'Part')}${j.rev ? ' rev ' + esc(j.rev) : ''} · photo check</h1>
    <div class="meta">${j.material ? esc(j.material) + ' · ' : ''}${j.thickness ? SC.fmtU(j.thickness) + ' ' + SC.uLbl() + ' · ' : ''}${esc(d.toLocaleString())} · ${c.PASS} pass, ${c.OUT} out, ${c.CHECK} need a gauge, ${c.left} not done</div>
    <table><thead><tr><th>#</th><th>Check</th><th>Spec</th><th>Measured</th><th>Photo ±</th><th>Result</th><th>Photo</th></tr></thead><tbody>
    ${j.checks.map((k, i) => { const r = k.result; return `<tr><td class="n">${i + 1}</td><td>${esc(k.label)}${k.where ? '<br><small>' + esc(k.where) + '</small>' : ''}</td><td class="n">${esc(specTxt(k))}</td><td class="n">${esc(resTxt(r))}</td><td class="n">${r && r.unc != null ? esc(SC.fmtUnc(r.unc, r.kind)) : ''}</td><td>${r ? esc(r.note ? (r.status === 'PASS' ? 'OK' : 'NOT OK') : r.status || '—') : 'not done'}</td><td>${r && r.thumb ? `<img alt="" src="${r.thumb}">` : ''}</td></tr>`; }).join('')}
    </tbody></table>
    <div class="foot">Screened with Scribe from phone photos. Not a calibrated inspection. CHECK means the reading was too close to the limit to call from a photo. ${j.source === 'ai' ? 'Targets were read from the print by AI and should be confirmed against the drawing.' : 'Targets were entered by hand.'}</div>`;
  setTimeout(() => { try { window.print(); } catch (e) { toast('Printing isn’t available here'); } }, 60);
}
function csv(j) {
  const rows = [['part', 'rev', 'check', 'type', 'where', 'target', 'tol', 'unit', 'measured', 'photo_uncertainty', 'result', 'time']];
  for (const k of j.checks) {
    const r = k.result, kind = k.kind === 'angle' ? 'deg' : 'mm';
    rows.push([j.part || '', j.rev || '', k.label, kindName(k.kind), k.where || '', k.kind === 'note' ? '' : SC.csvNum(k.target, kind), k.kind === 'note' ? '' : SC.csvNum(k.tol, kind), k.kind === 'note' ? '' : k.kind === 'angle' ? 'deg' : SC.uLbl(),
      r && !r.note ? SC.csvNum(r.value, r.kind) : '', r && !r.note ? SC.csvNum(r.unc, r.kind) : '', r ? (r.note ? (r.status === 'PASS' ? 'OK' : 'NOT OK') : r.status || '') : '', r ? new Date(r.t).toISOString() : '']);
  }
  const name = 'scribe-job-' + (j.part || 'part').replace(/[^\w.-]+/g, '_') + '.csv';
  if (SC.download(name, SC.csvOf(rows))) toast('CSV saved'); else toast('Download blocked here');
}

if (activeId && !active()) setActive(null);
paintBar();
})();
