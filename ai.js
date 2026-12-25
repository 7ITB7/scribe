/* Scribe AI: optional, on your own OpenRouter key. Everything else works without it.
   Read the print: photo of a drawing or op sheet → a check plan with targets and tolerances.
   Defect Doctor: photo of a formed part → forming defects ringed on the photo, with likely cause and fix. */
(() => {
'use strict';
const SC = window.Scribe, { store, esc, $, toast, openSheet, closeSheet } = SC;

const AI_URL = 'https://openrouter.ai/api/v1/chat/completions';
const AI_FALLBACK_MODEL = 'google/gemini-2.5-flash';
const AI = {
  key: store.get('ai.key', ''),
  model: store.get('ai.model', ''),
  auto: store.get('ai.auto', ''),
  cap: store.get('ai.cap', 3),
  spend: store.get('ai.spend', { month: '', usd: 0, calls: 0, all: 0 }),
  cache: store.get('ai.cache', {}),
  models: null,
};
const VOICE = 'You work inside Scribe, a phone photo gauge used on a sheet metal shop floor (press brakes, rolls, hydroforming). Be accurate, concrete and brief, in plain shop English. Never invent numbers you cannot see. When you infer, say "probably". Reply with one JSON object only, no markdown, no commentary.';

/* ---------- plumbing ---------- */
const monthKey = () => new Date().toISOString().slice(0, 7);
function aiMonth() { if (AI.spend.month !== monthKey()) { AI.spend.month = monthKey(); AI.spend.usd = 0; AI.spend.calls = 0; store.set('ai.spend', AI.spend); } }
function aiAddSpend(c) { aiMonth(); AI.spend.usd += c || 0; AI.spend.all += c || 0; AI.spend.calls++; store.set('ai.spend', AI.spend); }
const usd = v => v == null ? '' : v === 0 ? '$0' : v < 0.01 ? '$' + v.toFixed(4) : '$' + v.toFixed(2);
const aiModel = () => AI.model || AI.auto || AI_FALLBACK_MODEL;
const cut = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
function aiErr(kind, msg) { const e = new Error(msg); e.kind = kind; return e; }
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i += 7) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + ':' + s.length; }

function cacheGet(k) { const v = AI.cache[k]; return v ? v.v : null; }
function cacheSet(k, v) {
  AI.cache[k] = { t: Date.now(), v };
  const keys = Object.keys(AI.cache);
  if (keys.length > 120) keys.sort((a, b) => AI.cache[a].t - AI.cache[b].t).slice(0, keys.length - 120).forEach(x => delete AI.cache[x]);
  if (!store.set('ai.cache', AI.cache)) { AI.cache = {}; store.set('ai.cache', {}); }
}
function aiJSON(s) {
  s = String(s || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(s); } catch (e) { /* fall through */ }
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { /* give up */ } }
  return null;
}
async function aiCall({ system, text, images = [], maxTokens = 1800, ms = 90000 }) {
  if (!AI.key) throw aiErr('nokey', 'Add your OpenRouter key under More to use the AI helpers.');
  aiMonth();
  if (AI.cap > 0 && AI.spend.usd >= AI.cap) throw aiErr('cap', `You've reached your ${usd(AI.cap)} limit for this month. You can raise it under More.`);
  if (!AI.model && !AI.auto) await aiLoadModels().catch(() => null);
  const content = images.length ? [{ type: 'text', text }, ...images.map(u => ({ type: 'image_url', image_url: { url: u } }))] : text;
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), ms);
  let r, d;
  try {
    r = await fetch(AI_URL, {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + AI.key, 'Content-Type': 'application/json', 'HTTP-Referer': location.origin + location.pathname, 'X-Title': 'Scribe' },
      body: JSON.stringify({ model: aiModel(), messages: [{ role: 'system', content: VOICE + '\n\n' + system }, { role: 'user', content }], max_tokens: maxTokens, temperature: 0.2, usage: { include: true } })
    });
    d = await r.json().catch(() => ({}));
  } catch (e) {
    throw aiErr('net', e.name === 'AbortError' ? 'The AI took too long to answer. Try again.' : 'Couldn\'t reach OpenRouter. Check your connection.');
  } finally { clearTimeout(timer); }
  const choice = d.choices && d.choices[0];
  const em = (d.error && d.error.message) || (choice && choice.error && choice.error.message) || '';
  if (!r.ok || d.error || (choice && choice.error)) {
    const code = r.ok ? (d.error && d.error.code) || (choice.error && choice.error.code) : r.status;
    if (code === 401) throw aiErr('key', 'OpenRouter didn\'t accept the key. Check it under More.');
    if (code === 402) throw aiErr('credit', 'Your OpenRouter account is out of credit. Add some at openrouter.ai, or switch to a free model.');
    if (code === 429) throw aiErr('busy', 'OpenRouter says too many requests right now. Wait a minute or pick another model.');
    if (code === 404 || /model/i.test(em)) throw aiErr('model', `That model isn't available (${cut(em, 100)}). Pick another under More.`);
    throw aiErr('other', cut(em || 'OpenRouter error ' + code, 180));
  }
  const cost = d.usage && typeof d.usage.cost === 'number' ? d.usage.cost : 0;
  aiAddSpend(cost);
  const msg = choice && choice.message && choice.message.content;
  const out = Array.isArray(msg) ? msg.map(x => x.text || '').join('') : String(msg || '');
  const json = aiJSON(out);
  if (!json) throw aiErr('shape', 'The AI answered in a shape Scribe couldn\'t read. Try again, or pick another model.');
  return { json, cost, model: d.model || aiModel() };
}
async function aiLoadModels() {
  if (AI.models) return AI.models;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
  let d; try { d = await (await fetch('https://openrouter.ai/api/v1/models', { signal: ctl.signal })).json(); } finally { clearTimeout(t); }
  AI.models = (d.data || []).filter(m => ((m.architecture && m.architecture.input_modalities) || []).includes('image') && ((m.architecture && m.architecture.output_modalities) || ['text']).includes('text'))
    .map(m => ({ id: m.id, name: m.name || m.id, inUSD: parseFloat((m.pricing && m.pricing.prompt) || '0') * 1e6, ctx: m.context_length || 0 }))
    .filter(m => m.inUSD >= 0 && !/^openrouter\//.test(m.id) && !/\(batch\)|router/i.test(m.name))
    .sort((a, b) => a.inUSD - b.inUSD || a.name.localeCompare(b.name));
  const th = aiPreset('thrifty');
  if (th && !AI.auto) { AI.auto = th.id; store.set('ai.auto', AI.auto); }
  return AI.models;
}
function aiPreset(kind) {
  const list = AI.models || [];
  const ver = id => { const m = /-(\d+(?:\.\d+)?)/.exec(id); return m ? parseFloat(m[1]) : 0; };
  const newest = re => list.filter(m => re.test(m.id)).sort((a, b) => ver(b.id) - ver(a.id) || a.id.length - b.id.length)[0];
  if (kind === 'thrifty') return newest(/^google\/gemini-[\d.]+-flash$/) || newest(/^google\/gemini-[\d.]+-flash/) || newest(/^openai\/gpt-[\d.]+-mini$/);
  if (kind === 'sharp') return newest(/^google\/gemini-[\d.]+-pro$/) || newest(/^openai\/gpt-[\d.]+$/);
  if (kind === 'free') return list.filter(m => /:free$/.test(m.id)).sort((a, b) => b.ctx - a.ctx)[0];
  return null;
}
async function fileToData(file, max, q) {
  const url = URL.createObjectURL(file);
  try {
    const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q);
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- shared bits of UI ---------- */
const ICO = id => `<svg viewBox="0 0 24 24"><use href="#${id}"/></svg>`;
function box(label) {
  const el = document.createElement('div'); el.className = 'aibox'; el.setAttribute('aria-live', 'polite');
  el.innerHTML = `<div class="hd">${ICO('i-spark')}${esc(label)}<span class="cost"></span></div><div class="bd"></div>`;
  const bd = el.querySelector('.bd'), cost = el.querySelector('.cost');
  return {
    el, bd,
    think(t) { bd.innerHTML = `<div class="thinking"><i></i>${esc(t)}</div>`; },
    cost(v, cached) { cost.textContent = cached ? 'saved earlier · free' : v ? usd(v) : ''; },
    fail(e) {
      bd.innerHTML = `<p>${esc(e.message || 'Something went wrong.')}</p>`;
      if (['nokey', 'key', 'credit', 'model', 'cap'].includes(e.kind)) {
        const b = document.createElement('button'); b.className = 'btn sm ai'; b.type = 'button'; b.innerHTML = ICO('i-key') + 'AI settings';
        b.onclick = () => { closeSheet(); SC.go('more'); }; bd.append(b);
      }
    }
  };
}
// One-time warning before sending drawings anywhere.
function printWarning() {
  if (store.get('ai.printOk', false)) return Promise.resolve(true);
  return new Promise(res => {
    let answered = false;
    const body = openSheet(`<span class="kick">Before you send a print</span><h2>Keep controlled drawings on paper</h2>
      <p class="lede">Read the print sends a photo of the drawing to OpenRouter and the AI company behind the model you picked. Don't use it on drawings that are export-controlled (ITAR or EAR) or that a customer marks proprietary, unless your shop has cleared that. It's fine for your own sketches, op sheets you're allowed to share, and practice parts.</p>
      <div class="bar"><button class="btn" type="button" data-a="no">Cancel</button><button class="btn primary" type="button" data-a="ok">I understand</button></div>`,
      () => { if (!answered) res(false); });
    body.addEventListener('click', e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      answered = true; if (b.dataset.a === 'ok') store.set('ai.printOk', true);
      res(b.dataset.a === 'ok'); closeSheet();
    });
  });
}

/* ---------- Read the print ---------- */
const PRINT_SYS = `Read this photo of an engineering drawing, sheet metal flat or formed part print, or shop op sheet, and build an inspection plan of the features a phone photo gauge can check.
The gauge measures: included bend angles (degrees), inside bend radii, hole diameters, and straight lengths (flange lengths, overall lengths, hole-to-edge).
Return {"part":"part number or name or empty","rev":"","material":"e.g. 5052-H32 or empty","thickness":number or null,"units":"in" or "mm" (the print's units),
"general_tol":{"linear":number or null,"angle":number or null,"note":"what the title block says"},
"checks":[{"kind":"angle|radius|hole|length|note","label":"short name a press operator would use, e.g. Flange A bend, Ø .190 holes (4X)","nominal":number,"plus":number,"minus":number,"unit":"in|mm|deg","where":"where on the part, a few words","from_general":true or false}],
"unreadable":["anything you could not read clearly"],"confidence":"high|medium|low"}.
Rules: angles are the INCLUDED angle between flanges in degrees (a 90° bend is 90; if the print calls out the bend from flat, convert to included). Radii are inside radii. Holes are diameters; one check per size with the count in the label. If a dimension has no tolerance, use the title-block general tolerance and set from_general true. Asymmetric tolerances keep their own plus and minus. Things a photo can't measure (finish, hardness, deburr, flatness, notes) go in as kind "note" with nominal 0. Up to 20 checks, most important first. Never guess a number you can't read: put it in unreadable instead.`;
async function readPrint(file) {
  const data = await fileToData(file, 2000, 0.86);
  const ck = 'print|' + aiModel() + '|' + hash(data);
  const hit = cacheGet(ck);
  if (hit) return { plan: hit, cost: 0, cached: true };
  const r = await aiCall({ system: PRINT_SYS, text: 'Here is the print. Build the check plan.', images: [data], maxTokens: 2500, ms: 120000 });
  const plan = cleanPlan(r.json);
  if (!plan.checks.length) throw aiErr('shape', 'The AI couldn\'t find any checks on that photo. Try a sharper, flatter shot of the drawing.');
  cacheSet(ck, plan);
  return { plan, cost: r.cost, cached: false };
}
function cleanPlan(j) {
  const n = v => { const x = parseFloat(v); return isFinite(x) ? x : null; };
  const units = j.units === 'mm' ? 'mm' : 'in';
  const toMM = (v, u) => v == null ? null : (u || units) === 'mm' ? v : v * 25.4;
  const kinds = ['angle', 'radius', 'hole', 'length', 'note'];
  const checks = (Array.isArray(j.checks) ? j.checks : []).slice(0, 24).map(c => {
    const kind = kinds.includes(c.kind) ? c.kind : 'note';
    let nom = n(c.nominal), plus = n(c.plus), minus = n(c.minus);
    if (plus != null) plus = Math.abs(plus); if (minus != null) minus = Math.abs(minus);
    if (plus == null && minus != null) plus = minus; if (minus == null && plus != null) minus = plus;
    // center the band so a symmetric ± check matches the print's limits
    let target = nom, tol = null;
    if (nom != null && plus != null) { target = nom + (plus - minus) / 2; tol = (plus + minus) / 2; }
    const u = kind === 'angle' ? 'deg' : (c.unit === 'mm' || c.unit === 'in') ? c.unit : units;
    if (kind !== 'angle' && kind !== 'note') { target = toMM(target, u); tol = toMM(tol, u); }
    return { id: Math.random().toString(36).slice(2, 9), kind, label: cut(String(c.label || kind), 60), target: kind === 'note' ? null : target, tol: kind === 'note' ? null : tol,
      where: cut(String(c.where || ''), 80), fromGeneral: !!c.from_general, nominal: nom, plus, minus, printUnit: u, result: null };
  }).filter(c => c.kind === 'note' || c.target != null);
  return {
    part: cut(String(j.part || ''), 40), rev: cut(String(j.rev || ''), 10), material: cut(String(j.material || ''), 30),
    thickness: n(j.thickness) != null ? toMM(n(j.thickness)) : null, units,
    general: j.general_tol && j.general_tol.note ? cut(String(j.general_tol.note), 120) : '',
    unreadable: (Array.isArray(j.unreadable) ? j.unreadable : []).map(s => cut(String(s), 80)).slice(0, 8),
    confidence: ['high', 'medium', 'low'].includes(j.confidence) ? j.confidence : 'medium', checks
  };
}

/* ---------- Defect Doctor ---------- */
const DOC_SYS = `Look at this photo of a formed sheet metal part and find visible forming defects.
Think about: cracking or orange peel on the outside of bends, wrinkling or buckling on flanges (especially hydroformed or stretch flanges), oil canning, twist or bow, flare or uneven bend angle along a bend, die or punch marks, galling or scratches, thinning or necking, springback that left a bend open, bend off the bend line, holes distorted by a nearby bend, burrs, edge cracking from shearing.
Return {"summary":"one or two sentences on the overall state","defects":[{"name":"plain name","x":0 to 1,"y":0 to 1,"r":0.02 to 0.3,"severity":"low|medium|high","why":"probable cause","fix":"what to change at the brake, hydroform press or rolls","confidence":"high|medium|low"}],"next_check":"one physical check to confirm"}.
x and y are the centre of the defect as fractions of the image width and height from the top-left; r is the ring radius as a fraction of the image width. Only report what you can actually see. An empty list is a fine answer for a clean part. This is a visual screen, not an inspection, so keep claims modest.`;
const PROCS = [['brake', 'Press brake'], ['hydro', 'Hydroform'], ['rolls', 'Rolls'], ['other', 'Other']];
function openDoctor() {
  const S = SC.S;
  if (!S.img) { toast('Load a photo first'); return; }
  const last = store.get('ai.docLast', { proc: 'brake', note: '' });
  const mat = SC.matName(), thk = SC.thkMM();
  const html = `<span class="kick">Defect Doctor</span><h2>What does this part show?</h2>
    <p class="lede">The AI looks for forming defects on this photo, rings them, and says the likely cause and the fix. It's a second pair of eyes, not an inspection.</p>
    <label class="fl"><span>How it was formed</span><select id="ddProc">${PROCS.map(([v, l]) => `<option value="${v}"${last.proc === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="fl"><span>Anything it should know <em>(optional)</em></span><input id="ddNote" type="text" placeholder="e.g. cracks on 2 of 10 parts" value="${esc(last.note || '')}"></label>
    <p class="small">${mat ? 'Material from Springback: ' + esc(mat) + (thk ? ', ' + SC.fmtU(thk) + ' ' + SC.uLbl() : '') + '. ' : ''}Sends this photo to OpenRouter${AI.key ? '' : ' once you add a key'}.</p>
    <div class="bar"><button class="btn" type="button" data-close>Cancel</button><button class="btn ai" type="button" id="ddGo">${ICO('i-spark')}Look for defects</button></div>
    <div id="ddOut"></div>`;
  const body = openSheet(html);
  body.querySelector('#ddGo').addEventListener('click', async () => {
    const proc = body.querySelector('#ddProc').value, note = body.querySelector('#ddNote').value.trim();
    store.set('ai.docLast', { proc, note });
    const b = box('Defect Doctor'); body.querySelector('#ddOut').replaceChildren(b.el);
    if (!AI.key) { b.fail(aiErr('nokey', 'Defect Doctor needs your OpenRouter key. Add it under More. A look usually costs about a cent.')); return; }
    b.think('Looking over the part…');
    try {
      const ph = SC.photo(1400, 0.84);
      const ctxTxt = `Process: ${PROCS.find(p => p[0] === proc)[1]}.${mat ? ' Material: ' + mat + '.' : ''}${thk ? ' Thickness: ' + (thk / 25.4).toFixed(3) + ' in.' : ''}${note ? ' Operator note: ' + note : ''}`;
      const ck = 'doc|' + aiModel() + '|' + proc + '|' + note + '|' + hash(ph.url);
      let j = cacheGet(ck), cost = 0, cached = !!j;
      if (!j) { const r = await aiCall({ system: DOC_SYS, text: ctxTxt, images: [ph.url], maxTokens: 1600 }); j = r.json; cost = r.cost; cacheSet(ck, j); }
      showDoctor(b, j, cost, cached);
    } catch (e) { b.fail(e); }
  });
}
function showDoctor(b, j, cost, cached) {
  const S = SC.S, n = v => { const x = parseFloat(v); return isFinite(x) ? x : null; };
  const defs = (Array.isArray(j.defects) ? j.defects : []).slice(0, 8).map(d => ({
    name: cut(String(d.name || 'Defect'), 50), x: n(d.x), y: n(d.y), r: n(d.r), sev: ['low', 'medium', 'high'].includes(d.severity) ? d.severity : 'low',
    why: cut(String(d.why || ''), 220), fix: cut(String(d.fix || ''), 260), conf: String(d.confidence || '')
  }));
  const marks = defs.filter(d => d.x != null && d.y != null && d.x >= 0 && d.x <= 1 && d.y >= 0 && d.y <= 1)
    .map(d => ({ x: d.x * S.imgW, y: d.y * S.imgH, r: SC.G.clamp(d.r || 0.06, 0.02, 0.3) * S.imgW, sev: d.sev }));
  SC.setMarks(marks);
  b.cost(cost, cached);
  let html = `<p>${esc(cut(String(j.summary || ''), 300)) || (defs.length ? '' : 'No clear defects visible in this photo.')}</p>`;
  html += defs.map((d, i) => `<div class="defect"><span class="dn ${d.sev === 'high' ? 'hi' : d.sev === 'medium' ? 'md' : ''}">${i + 1}</span><div>
    <h4>${esc(d.name)}</h4>${d.why ? `<p><b>Likely cause:</b> ${esc(d.why)}</p>` : ''}${d.fix ? `<p><b>Try:</b> ${esc(d.fix)}</p>` : ''}
    <p class="small">${esc(d.sev)} severity${d.conf ? ' · ' + esc(d.conf) + ' confidence' : ''}</p></div></div>`).join('');
  if (j.next_check) html += `<p class="small"><b style="color:var(--steel)">Confirm with:</b> ${esc(cut(String(j.next_check), 200))}</p>`;
  html += `<p class="small">AI look, not an inspection. Rings stay on the photo until you load a new one or clear.</p>
    <div class="bar"><button class="btn sm" type="button" data-close>See the rings</button></div>`;
  b.bd.innerHTML = html;
}
$('#docBtn').addEventListener('click', openDoctor);

/* ---------- settings card (More tab) ---------- */
function renderCard() {
  aiMonth();
  const el = $('#aiCard'), cur = aiModel();
  const capPct = AI.cap > 0 ? Math.min(100, AI.spend.usd / AI.cap * 100) : 0;
  const keyPart = AI.key
    ? `<p class="small" id="keyMsg">Key saved on this phone, ending ${esc(AI.key.slice(-4))}.</p>
       <div class="bar"><button class="btn sm" type="button" id="keyCheck">Check the key</button><button class="btn sm" type="button" id="keyForget">Forget the key</button></div>`
    : `<p class="small">Paste an OpenRouter key. It stays on this phone and is only sent to OpenRouter. Make one at <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>.</p>
       <div class="keyrow"><input id="keyIn" type="password" placeholder="sk-or-…" autocomplete="off" spellcheck="false" aria-label="OpenRouter key"><button class="btn ai" type="button" id="keySave">Save</button></div>`;
  const presets = [['thrifty', 'Thrifty'], ['sharp', 'Sharpest'], ['free', 'Free']].map(([k, l]) => { const m = AI.models && aiPreset(k); return m ? `<option value="${esc(m.id)}">${l}: ${esc(m.name)}</option>` : ''; }).join('');
  const all = (AI.models || []).map(m => `<option value="${esc(m.id)}">${esc(m.name)} · ${m.inUSD ? usd(m.inUSD) + '/M in' : 'free'}</option>`).join('');
  el.innerHTML = `<h3>AI helpers <span class="small" style="font-weight:400">optional</span></h3>
    <ul class="feat">
      <li><b>Read the print.</b> Snap the drawing or op sheet and Scribe builds the whole check plan: every bend, radius, hole and length with its tolerance. Find it in the Job tab.</li>
      <li><b>Defect Doctor.</b> The sparkle button on a photo. It rings cracks, wrinkles, flare and marks, and says the likely cause and what to change at the brake, hydroform or rolls.</li>
    </ul>
    ${keyPart}
    <label class="fl" style="margin-top:12px"><span>Model <em>(must see pictures)</em></span><select id="aiModel">${(AI.models || []).some(m => m.id === cur) ? '' : `<option value="${esc(cur)}">${esc(cur)}</option>`}${presets}${all}</select></label>
    <div class="spendrow"><span>This month ${usd(AI.spend.usd)} · ${AI.spend.calls} request${AI.spend.calls === 1 ? '' : 's'}</span><span>${AI.cap > 0 ? 'stop at ' + usd(AI.cap) : 'no limit'}</span></div>
    <div class="spend"><i style="width:${capPct}%"></i></div>
    <div class="g2"><label class="fl"><span>Monthly limit ($)</span><input id="aiCap" type="number" min="0" step="0.5" inputmode="decimal" value="${AI.cap}"></label>
    <div class="fl"><span style="display:block;font-family:var(--mono);font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--steel-3);margin-bottom:5px">Saved answers</span><button class="btn sm full" type="button" id="aiClear">Clear ${Object.keys(AI.cache).length}</button></div></div>
    <p class="small">Answers are saved on the phone, so asking about the same photo again is free. A reading usually costs about a cent on the Thrifty model.</p>`;
  const q = s => el.querySelector(s);
  const sel = q('#aiModel'); sel.value = cur;
  sel.addEventListener('change', () => { AI.model = sel.value; store.set('ai.model', sel.value); renderCard(); toast('Model set'); });
  q('#aiCap').addEventListener('change', e => { AI.cap = Math.max(0, parseFloat(e.target.value) || 0); store.set('ai.cap', AI.cap); renderCard(); toast(AI.cap ? `Limit set to ${usd(AI.cap)} a month` : 'No monthly limit'); });
  q('#aiClear').addEventListener('click', () => { AI.cache = {}; store.set('ai.cache', {}); renderCard(); toast('Saved answers cleared'); });
  if (AI.key) {
    q('#keyForget').addEventListener('click', () => { AI.key = ''; store.set('ai.key', ''); renderCard(); toast('Key removed from this phone'); });
    q('#keyCheck').addEventListener('click', async () => {
      const m = q('#keyMsg'); m.textContent = 'Checking with OpenRouter…';
      try {
        const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: 'Bearer ' + AI.key } });
        const d = await r.json();
        if (!r.ok) throw new Error(r.status === 401 ? 'OpenRouter didn\'t accept this key.' : (d.error && d.error.message) || 'error ' + r.status);
        const k = d.data || {};
        m.textContent = `Key works. Used ${usd(k.usage || 0)} so far${k.limit != null ? `, ${usd(k.limit_remaining)} left on this key` : ''}${k.is_free_tier ? ' (free tier)' : ''}.`;
      } catch (e) { m.textContent = e.message && !/fetch/i.test(e.message) ? e.message : 'Couldn\'t reach OpenRouter.'; }
    });
  } else {
    const inp = q('#keyIn');
    const save = () => {
      const v = inp.value.trim();
      if (!/^sk-or-/.test(v)) { toast('OpenRouter keys start with sk-or-'); return; }
      AI.key = v; store.set('ai.key', v); renderCard(); toast('AI helpers are on');
    };
    q('#keySave').addEventListener('click', save);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
  }
}
const prevScreen = SC.hooks.screen;
SC.hooks.screen = id => { if (prevScreen) prevScreen(id); if (id === 'more') { renderCard(); aiLoadModels().then(() => { if ($('#scr-more').classList.contains('active')) renderCard(); }).catch(() => {}); } };
const prevImg = SC.hooks.imageChanged;
SC.hooks.imageChanged = () => { if (prevImg) prevImg(); };

SC.ai = { readPrint, printWarning, box, hasKey: () => !!AI.key, usd };
})();
