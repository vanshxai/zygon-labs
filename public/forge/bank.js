/* ZYGON FORGE data bank: materials, constants, formula calculator, per-part datasheet.
   Data: data/databank.json (built by gen_databank.py). Everything is reference data, not measurements. */
let DB = null;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;' }[c]));
const fmt = v => {
  if (typeof v !== 'number' || !isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a === 0) return '0';
  return (a >= 1e5 || a < 1e-3) ? v.toExponential(3) : String(+v.toPrecision(5));
};

/* ---------- formula evaluation ---------- */
const MATHNAMES = ['sqrt','pow','exp','log','log10','sin','cos','tan','asin','acos','atan','atan2','abs','min','max','sinh','cosh','tanh'];
let fnCache = {};
function compile(f) {
  if (fnCache[f.id]) return fnCache[f.id];
  const names = f.v.map(v => v.n), cn = Object.keys(DB.constants).filter(k => !names.includes(k));
  const fn = new Function(...names, ...cn, 'PI', ...MATHNAMES, `return (${f.e});`);
  return (fnCache[f.id] = (vals) => fn(...names.map(n => vals[n]), ...cn.map(k => DB.constants[k].v), Math.PI, ...MATHNAMES.map(n => Math[n])));
}
const allFormulas = () => Object.entries(DB.formulas).flatMap(([dom, list]) => list.map(f => ({ ...f, dom })));
const byId = id => allFormulas().find(f => f.id === id);
function evalF(id, vals) { const f = byId(id); if (!f) return NaN; const d = {}; f.v.forEach(v => d[v.n] = v.d); return compile(f)({ ...d, ...vals }); }

/* ---------- part -> numbers ---------- */
function compKey(part) {
  if (part.color === 'dowel') return part.p.dia >= 6.5 ? 'dowel_fat' : 'dowel_thin';
  if (part.color === 'wood') return 'frame_wood';
  if (part.type === 'shape') return 'chassis_sheet';
  return DB.components[part.type] ? part.type : null;
}
function matOf(part) { const c = DB.components[compKey(part)]; return DB.materials[part.p.mat] ? part.p.mat : (c ? c.mat : 'steel_mild'); }

export function massProps(geo) {            // closed-mesh volume, centroid and inertia (unit density), geometry in mm
  const pos = geo.attributes.position, idx = geo.index;
  const n = idx ? idx.count : pos.count, g = i => idx ? idx.getX(i) : i;
  let V = 0, cx = 0, cy = 0, cz = 0; const C = [0,0,0,0,0,0];     // xx yy zz xy xz yz second moments about origin
  const bb = { min:[1e9,1e9,1e9], max:[-1e9,-1e9,-1e9] };
  for (let i = 0; i < n; i += 3) {
    const a = [], b = [], c = [];
    for (const [arr, k] of [[a, i], [b, i+1], [c, i+2]]) { const j = g(k); arr.push(pos.getX(j), pos.getY(j), pos.getZ(j)); for (let q = 0; q < 3; q++) { bb.min[q] = Math.min(bb.min[q], arr[q]); bb.max[q] = Math.max(bb.max[q], arr[q]); } }
    const v = (a[0]*(b[1]*c[2]-b[2]*c[1]) - a[1]*(b[0]*c[2]-b[2]*c[0]) + a[2]*(b[0]*c[1]-b[1]*c[0])) / 6;
    V += v; cx += v*(a[0]+b[0]+c[0])/4; cy += v*(a[1]+b[1]+c[1])/4; cz += v*(a[2]+b[2]+c[2])/4;
    const S = [a[0]+b[0]+c[0], a[1]+b[1]+c[1], a[2]+b[2]+c[2]], d = (p, q) => a[p]*a[q]+b[p]*b[q]+c[p]*c[q] + S[p]*S[q];   // tetra with 4th vertex at origin
    const pq = [[0,0],[1,1],[2,2],[0,1],[0,2],[1,2]];
    pq.forEach(([p, q], k) => C[k] += v/10 * d(p, q) / 2 * 1);
  }
  if (Math.abs(V) < 1e-9) return null;
  const sg = V < 0 ? -1 : 1; V *= sg; const com = [cx*sg/V, cy*sg/V, cz*sg/V];
  const Cm = C.map(x => x*sg), tr = Cm[0]+Cm[1]+Cm[2];
  let I = [tr-Cm[0], tr-Cm[1], tr-Cm[2], -Cm[3], -Cm[4], -Cm[5]];      // Ixx Iyy Izz Ixy Ixz Iyz about origin (per unit density)
  const [x, y, z] = com;                                               // shift to centre of mass
  I = [I[0]-V*(y*y+z*z), I[1]-V*(x*x+z*z), I[2]-V*(x*x+y*y), I[3]+V*x*y, I[4]+V*x*z, I[5]+V*y*z];
  return { V, com, I, size:[bb.max[0]-bb.min[0], bb.max[1]-bb.min[1], bb.max[2]-bb.min[2]] };
}

function partContext(part) {
  const key = compKey(part), comp = key && DB.components[key], mid = matOf(part), M = DB.materials[mid] || {};
  const mp = massProps(part.mesh.geometry), ctx = { mid, M, comp, mp };
  const q = {};                                               // names usable by formulas
  if (M.rho) q.rho = M.rho; if (M.E) q.E = M.E*1e9; if (M.G) q.G = M.G*1e9; if (M.nu) q.nu = M.nu;
  if (M.Sy) q.Sy = M.Sy*1e6; if (M.Su) q.Su = M.Su*1e6; if (M.kth) q.kth = M.kth; if (M.cp) q.cp = M.cp; if (M.alpha) q.alpha = M.alpha*1e-6;
  if (M.rho_e) q.rho_e = M.rho_e;
  if (mp) {
    const Vm3 = mp.V*1e-9; q.Vol = Vm3;
    const typicalMass = comp && comp.typical && comp.typical.mass_g ? comp.typical.mass_g/1000 : null;
    ctx.mass = typicalMass || Vm3*(q.rho || 1000); ctx.massFromTypical = !!typicalMass;
    q.m = ctx.mass; q.W = ctx.mass*9.80665;
    const dens = ctx.mass/Vm3;                                // effective density (kg/m3)
    ctx.inertia = mp.I.map(v => v*1e-15*dens);               // mm^5 -> m^5 times kg/m3 = kg.m2
    ctx.com = mp.com; ctx.size = mp.size; q.L = Math.max(...mp.size)/1000;
  }
  if (part.type === 'disc' && part.p.dia) { const d = part.p.dia/1000, L = part.p.thick/1000; q.d = d; q.L = L; q.A = Math.PI*d*d/4; q.Ia = Math.PI*d**4/64; q.J = Math.PI*d**4/32; q.c = d/2; q.r = d/2; }
  ctx.q = q; return ctx;
}

/* ---------- datasheet in the properties panel ---------- */
function datasheet(part, host) {
  if (!DB) return;
  let ctx; try { ctx = partContext(part); } catch (e) { return; }
  const { comp, M, mid, q } = ctx, rows = [];
  const row = (k, v, cls = '') => rows.push(`<tr><td>${k}</td><td class="${cls}">${v}</td></tr>`);
  const opts = Object.entries(DB.materials).map(([id, m]) => `<option value="${id}" ${id === mid ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  host.insertAdjacentHTML('beforeend', `<h4>DATASHEET</h4><div class="ds"><label>Material<select id="dsMat">${opts}</select></label><table id="dsT"></table><div id="dsX"></div></div>`);
  if (M.src && /assumed/.test(M.src)) row('material source', `<span class="warn">${esc(M.src)}</span>`);
  if (M.rho) row('density', `${M.rho} kg/m³`);
  if (M.E) row('E / G / ν', `${M.E} GPa / ${M.G ?? '–'} GPa / ${M.nu ?? '–'}`);
  if (M.Sy) row('yield / ultimate', `${M.Sy} / ${M.Su} MPa`);
  if (M.kth) row('k · cp · α', `${M.kth} W/mK · ${M.cp} J/kgK · ${M.alpha} µ/K`);
  if (M.T_m || M.T_g || M.T_ignite || M.T_max) row('temperatures', [M.T_g && `Tg ${M.T_g}`, M.T_m && `Tm ${M.T_m}`, M.T_ignite && `ignite ${M.T_ignite}`, M.T_max && `max use ${M.T_max}`].filter(Boolean).join(' · ') + ' °C');
  if (ctx.mp) {
    row('bounding box', ctx.size.map(v => v.toFixed(1)).join(' × ') + ' mm');
    row('volume', (ctx.mp.V/1000).toFixed(2) + ' cm³');
    row('mass', `${(ctx.mass*1000).toFixed(1)} g` + (ctx.massFromTypical ? ' <span class="warn">(typical, weigh it)</span>' : ' (ρ·V)'), ctx.massFromTypical ? '' : '');
    row('centre of mass (local)', ctx.com.map(v => v.toFixed(1)).join(', ') + ' mm');
    row('inertia Ixx Iyy Izz', ctx.inertia.slice(0,3).map(fmt).join(' · ') + ' kg·m²');
  }
  if (q.d && q.L && q.E) {                                    // round bar: bending / buckling / vibration at a user load
    const F = 1;
    row('— round bar —', '');
    row('A · I · J', `${fmt(q.A)} m² · ${fmt(q.Ia)} m⁴ · ${fmt(q.J)} m⁴`);
    row('tip deflection @1 N', `${fmt(evalF('beam_cant_defl', { F, L:q.L, E:q.E, Ia:q.Ia })*1000)} mm (cantilever)`);
    row('bending stress @1 N', `${fmt(evalF('bend_stress', { M:F*q.L, c:q.d/2, Ia:q.Ia })/1e6)} MPa`);
    row('max tip load (SF 2)', `${fmt(q.Sy/2*q.Ia/(q.d/2)/q.L)} N`);
    row('Euler buckling (pinned)', `${fmt(evalF('euler_buckling', { E:q.E, Ia:q.Ia, K:1, L:q.L }))} N`);
    row('slenderness L/r', fmt(evalF('slenderness', { K:1, L:q.L, Ia:q.Ia, A:q.A })));
    row('1st cantilever mode', `${fmt(evalF('nat_freq_cantilever', { E:q.E, Ia:q.Ia, rho:q.rho, A:q.A, L:q.L }))} Hz`);
  }
  host.querySelector('#dsT').innerHTML = rows.join('');
  const x = host.querySelector('#dsX'); let h = '';
  if (comp) {
    const li = (arr, c) => arr && arr.length ? arr.map(t => `<li class="${c}">${esc(t)}</li>`).join('') : '';
    h += `<div class="cn">${esc(comp.name)}</div><ul>${li(comp.known, 'ok')}${li(comp.assumed, 'warn')}${li(comp.unknown, 'bad')}</ul>`;
    if (comp.typical) h += '<table>' + Object.entries(comp.typical).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('') + '</table>';
    if (comp.notes && comp.notes.length) h += `<ul>${comp.notes.map(t => `<li class="note">${esc(t)}</li>`).join('')}</ul>`;
    h += '<div class="chips">' + comp.formulas.filter(byId).map(id => `<a data-f="${id}">${esc(byId(id).n.split(/[(,—]/)[0].trim())}</a>`).join('') + '</div>';
  }
  h += '<button id="dsOpen" style="width:100%;margin-top:6px">▦ open data bank</button>';
  x.innerHTML = h;
  host.querySelector('#dsMat').onchange = e => { part.p.mat = e.target.value; api.save(); api.renderProps(); };
  x.querySelectorAll('[data-f]').forEach(a => a.onclick = () => openBank('formulas', a.dataset.f, part));
  x.querySelector('#dsOpen').onclick = () => openBank('materials', null, part);
}

/* ---------- overlay ---------- */
const CSS = `
#bank{position:fixed;left:170px;right:0;top:42px;bottom:0;background:rgba(5,8,13,.98);z-index:20;display:none;grid-template-rows:auto 1fr;font:13px/1.4 Consolas,monospace}
#bank.open{display:grid}
#bank .tabs{display:flex;gap:6px;padding:10px;border-bottom:1px solid var(--line);align-items:center}
#bank .tabs button.on{background:rgba(0,229,255,.14);border-color:var(--c);color:var(--c)}
#bank .tabs input{max-width:260px;margin-left:auto}
#bank .body{display:grid;grid-template-columns:minmax(260px,1fr) minmax(300px,1fr);min-height:0}
#bank .body.one{grid-template-columns:1fr}
#bank .col{overflow:auto;padding:10px;min-height:0}
#bank .col + .col{border-left:1px solid var(--line)}
#bank h5{margin:12px 0 4px;color:var(--c);font-weight:normal;letter-spacing:2px;font-size:11px}
#bank .it{padding:4px 6px;cursor:pointer;color:var(--dim);border:1px solid transparent}
#bank .it:hover{color:var(--txt)} #bank .it.sel{border-color:var(--c);color:var(--c)}
#bank table{border-collapse:collapse;width:100%} #bank td,#bank th{padding:3px 6px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
#bank th{color:var(--dim);font-weight:normal}
#bank .big{overflow:auto}
#side{overflow-x:hidden}
.ds{max-width:100%;overflow-wrap:anywhere}
.ds table{width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed} .ds td{padding:2px 4px;border-bottom:1px solid var(--line);vertical-align:top} .ds td:first-child{color:var(--dim);width:42%}
.ds select{width:100%;background:#050a10;color:var(--c);border:1px solid var(--line);font:inherit;padding:3px}
.ds label{display:block}
.ds ul,#bank ul{margin:6px 0;padding-left:16px;font-size:12px}
.ok{color:#7fe0a0}.warn{color:#ffb74d}.bad{color:#ff8a8a}.note{color:var(--dim)}
.cn{color:var(--c);margin-top:8px}
.chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}.chips a{border:1px solid var(--line);padding:2px 6px;cursor:pointer;color:var(--dim);font-size:11px}.chips a:hover{border-color:var(--c);color:var(--c)}
#bank .res{color:var(--c);font-size:20px;margin:10px 0}
#bank .ex{color:var(--dim);word-break:break-all}
`;
let tab = 'materials', sel = null, ctxPart = null, query = '', api = null;
const TABS = [['materials','Materials'],['formulas','Formulas'],['constants','Constants'],['components','Components'],['tables','Tables']];

function openBank(t, id, part) { if (t) tab = t; sel = id || sel; ctxPart = part || ctxPart; $('bank').classList.add('open'); render(); }
function render() {
  const b = $('bank'), q = query.toLowerCase();
  b.innerHTML = `<div class="tabs">${TABS.map(([k, n]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${n}</button>`).join('')}<input id="bq" placeholder="search…" value="${esc(query)}"><button id="bx">✕</button></div><div class="body ${['constants','tables'].includes(tab) ? 'one' : ''}"></div>`;
  b.querySelectorAll('[data-t]').forEach(x => x.onclick = () => { tab = x.dataset.t; sel = null; render(); });
  $('bx').onclick = () => b.classList.remove('open');
  const bq = $('bq'); bq.oninput = () => { query = bq.value; render(); $('bq').focus(); $('bq').setSelectionRange(query.length, query.length); };
  const body = b.querySelector('.body'), L = document.createElement('div'), R = document.createElement('div'); L.className = R.className = 'col';
  if (tab === 'materials') materialsView(L, R, q);
  else if (tab === 'formulas') formulasView(L, R, q);
  else if (tab === 'components') componentsView(L, R, q);
  else if (tab === 'constants') constantsView(L, q);
  else tablesView(L, q);
  body.appendChild(L); if (!['constants','tables'].includes(tab)) body.appendChild(R);
}
function list(L, items, onSel) {
  items.forEach(([id, label, group]) => {
    if (group) { const h = document.createElement('h5'); h.textContent = group; L.appendChild(h); }
    const d = document.createElement('div'); d.className = 'it' + (id === sel ? ' sel' : ''); d.textContent = label; d.onclick = () => { sel = id; render(); }; L.appendChild(d);
  });
}
function materialsView(L, R, q) {
  const items = []; let last = '';
  Object.entries(DB.materials).filter(([id, m]) => !q || (m.name + ' ' + m.cls).toLowerCase().includes(q)).forEach(([id, m]) => { items.push([id, m.name, m.cls !== last ? m.cls.toUpperCase() : null]); last = m.cls; });
  list(L, items); const m = DB.materials[sel || (items[0] && items[0][0])]; if (!m) return;
  const keys = { rho:['density','kg/m³'], E:['Young\'s modulus','GPa'], G:['shear modulus','GPa'], nu:['Poisson ratio',''], Sy:['yield / bending strength','MPa'], Su:['ultimate','MPa'], Sc:['compression ∥ grain','MPa'], kth:['thermal conductivity','W/mK'], cp:['specific heat','J/kgK'], alpha:['expansion α','µm/mK'], rho_e:['resistivity','Ω·m'], alpha_R:['resistance temp. coeff','1/K'], eps_r:['rel. permittivity',''], Br_T:['remanence','T'], T_g:['glass transition','°C'], T_m:['melting','°C'], T_print:['print temp','°C'], T_max:['max service temp','°C'], T_pyro:['pyrolysis starts','°C'], T_ignite:['ignition','°C'], mu_steel:['friction vs steel',''], moist_pct:['equilibrium moisture','%'], swell_tan:['swelling across grain','per %MC'], HHV_MJkg:['heat of combustion','MJ/kg'] };
  const mid = sel || items[0][0];
  R.innerHTML = `<div class="cn">${esc(m.name)}</div><div class="${/assumed/.test(m.src) ? 'warn' : 'note'}">source: ${esc(m.src)}</div><p>${esc(m.note || '')}</p><table>${Object.entries(keys).filter(([k]) => m[k] !== undefined).map(([k, [n, u]]) => `<tr><td>${n}</td><td>${fmt(m[k])} ${u}</td></tr>`).join('')}</table><p class="note">${esc(m.extra || '')}</p>` +
    (ctxPart ? `<button id="useMat" style="margin-top:8px">use for “${esc(ctxPart.name)}”</button>` : '');
  const u = R.querySelector('#useMat'); if (u) u.onclick = () => { ctxPart.p.mat = mid; api.save(); api.renderProps(); };
}
function formulasView(L, R, q) {
  const items = []; Object.entries(DB.formulas).forEach(([dom, ls]) => { let first = true; ls.filter(f => !q || (f.n + ' ' + f.id + ' ' + dom).toLowerCase().includes(q)).forEach(f => { items.push([f.id, f.n, first ? dom.toUpperCase() : null]); first = false; }); });
  list(L, items); const f = byId(sel || (items[0] && items[0][0])); if (!f) return;
  const q2 = ctxPart ? partContext(ctxPart).q : {};
  R.innerHTML = `<div class="cn">${esc(f.n)}</div><div class="ex">result = ${esc(f.e)}</div><div class="note">${esc(f.note || '')}</div><div id="fin" style="margin-top:8px"></div><div class="res" id="fres"></div>` + (ctxPart ? `<div class="note">inputs named like a property of “${esc(ctxPart.name)}” are pre-filled (SI units)</div>` : '');
  const vals = {}, inputs = {};
  const upd = () => { try { const v = compile(f)(vals); R.querySelector('#fres').textContent = `= ${fmt(v)} ${f.u}`; } catch (e) { R.querySelector('#fres').textContent = 'error: ' + e.message; } };
  f.v.forEach(v => {
    const pre = q2[v.n] !== undefined ? q2[v.n] : v.d; vals[v.n] = pre;
    const l = document.createElement('label'); l.innerHTML = `<span>${esc(v.n)} <span class="note">[${esc(v.u)}]</span></span>`;
    const i = document.createElement('input'); i.value = pre; if (q2[v.n] !== undefined) i.style.borderColor = '#7fe0a0'; i.oninput = () => { const n = parseFloat(i.value); vals[v.n] = isNaN(n) ? 0 : n; upd(); };
    l.appendChild(i); R.querySelector('#fin').appendChild(l);
  }); upd();
}
function componentsView(L, R, q) {
  const items = []; let last = ''; Object.entries(DB.components).filter(([k, c]) => !q || (c.name + c.group).toLowerCase().includes(q)).forEach(([k, c]) => { items.push([k, c.name, c.group !== last ? c.group.toUpperCase() : null]); last = c.group; });
  list(L, items); const k = sel || (items[0] && items[0][0]), c = DB.components[k]; if (!c) return;
  const li = (a, cl) => (a || []).map(t => `<li class="${cl}">${esc(t)}</li>`).join('');
  R.innerHTML = `<div class="cn">${esc(c.name)}</div><div>default material: ${esc(DB.materials[c.mat].name)}</div><ul>${li(c.known, 'ok')}${li(c.assumed, 'warn')}${li(c.unknown, 'bad')}</ul>` +
    (c.typical ? '<table>' + Object.entries(c.typical).map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('') + '</table>' : '') +
    `<ul>${li(c.notes, 'note')}</ul><div class="chips">${c.formulas.filter(byId).map(id => `<a data-f="${id}">${esc(byId(id).n.split(/[(,—]/)[0].trim())}</a>`).join('')}</div>`;
  R.querySelectorAll('[data-f]').forEach(a => a.onclick = () => { tab = 'formulas'; sel = a.dataset.f; render(); });
}
function constantsView(L, q) {
  L.innerHTML = '<table><tr><th>name</th><th>value</th><th>unit</th><th></th></tr>' + Object.entries(DB.constants).filter(([k, c]) => !q || (k + c.n).toLowerCase().includes(q)).map(([k, c]) => `<tr><td>${k}</td><td>${c.v}</td><td>${esc(c.u)}</td><td class="note">${esc(c.n)}</td></tr>`).join('') + '</table><p class="note">All names are usable inside formulas.</p>';
}
function tablesView(L, q) {
  L.innerHTML = `<h5>FRICTION (static, dry)</h5><table>${DB.friction.map(r => `<tr><td>${esc(r[0])}</td><td>${r[1]}</td><td class="note">${r[2]}</td></tr>`).join('')}</table>
  <h5>TEMPERATURES THAT MATTER FOR THIS BUILD</h5><table>${DB.thermal_limits.map(r => `<tr><td>${esc(r[0])}</td><td>${r[1]} °C</td><td class="note">${esc(r[2])}</td></tr>`).join('')}</table>
  <h5>FLUIDS</h5><table>${Object.values(DB.fluids).map(f => `<tr><td>${esc(f.name)}</td><td>ρ ${f.rho} · cp ${f.cp} · k ${f.kth} · µ ${f.mu} · Pr ${f.Pr}</td><td class="note">${esc(f.note)}</td></tr>`).join('')}</table>`;
}

export async function init(a) {
  api = a;
  DB = await (await fetch('data/databank.json')).json();
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const d = document.createElement('div'); d.id = 'bank'; document.body.appendChild(d);
  $('openBank').onclick = () => openBank();
  window.bankDatasheet = datasheet;
  window.bankApi = { evalF, byId, allFormulas, partContext, DB: () => DB };
  api.renderProps();
}
