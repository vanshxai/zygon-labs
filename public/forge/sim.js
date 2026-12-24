/* ZYGON FORGE assembly + motor simulation.
   Model: every part may be ATTACHED to one parent part (rigid), either to a motor's body or to its rotating shaft.
   A gear may MESH with another gear (angle ratio -zA/zB). A motor turns its shaft with a torque-speed line
   T = Ts (1 - w/w0); the load is found numerically from everything that moves when the shaft turns:
   effective inertia Jeff = sum( w'I w + m v^2 ), gravity torque Q = sum( m g . v ) (finite difference of the pose chain).
   NOT modelled: collisions, friction in joints, belt/tendon elasticity, gear backlash, bending of the sticks, nested motors' coupling. */
let A = null, THREE = null;
const g_vec = () => new THREE.Vector3(0, 0, -9.80665);
const byId = id => A.parts().find(p => p.id === id);
const isMotor = p => p.type === 'motor' || p.type === 'ttmotor';
const spins = p => p.type === 'gear' || p.type === 'disc';

function jointOf(p) {                       // pivot / axis / tip in the part's local frame (mm)
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  if (p.type === 'motor') { const D = p.p.dia; return { pivot: V(.62*D, 0, 0), axis: V(0, 0, 1), tip: V(.62*D, 0, 2.17*D) }; }
  if (p.type === 'ttmotor') { const s = p.p.scale; return { pivot: V(0, 0, 7*s), axis: V(1, 0, 0), tip: V(19.5*s, 0, 7*s) }; }
  if (spins(p)) return { pivot: V(0, 0, 0), axis: V(0, 0, 1), tip: V(0, 0, p.p.thick || 0) };
  return null;
}
const axisW = (p, M) => jointOf(p).axis.clone().transformDirection(M || A.poseMatrix(p));
const isDesc = (anc, p) => { let q = p, n = 0; while (q && q.link && q.link.parent && n++ < 50) { if (q.link.parent === anc.id) return true; q = byId(q.link.parent); } return false; };
const rotAbout = (pivot, axis, th) => new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z)
  .multiply(new THREE.Matrix4().makeRotationAxis(axis, th)).multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));

/* ================= assembly panel (properties) ================= */
function panel(part, host) {
  const others = A.parts().filter(q => q !== part);
  const L = part.link || (part.link = {});
  const mkSel = (label, opts, val, on) => {
    const l = document.createElement('label'); l.append(label);
    const s = document.createElement('select'); s.style.cssText = 'width:100%;background:#050a10;color:var(--c);border:1px solid var(--line);font:inherit;padding:3px;min-width:0';
    s.innerHTML = opts.map(([v, t]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${t}</option>`).join('');
    s.onchange = () => on(s.value); l.appendChild(s); host.appendChild(l);
  };
  host.insertAdjacentHTML('beforeend', '<h4>ASSEMBLY</h4>');
  const cand = others.filter(q => !isDesc(part, q));
  mkSel('Attached to', [['', '— free —'], ...cand.map(q => [q.id, q.name])], L.parent || '', v => {
    L.parent = v ? +v : null; if (!L.mode) L.mode = 'body'; A.save(); A.renderList(); A.renderProps();
  });
  const par = L.parent && byId(L.parent);
  if (par && isMotor(par)) mkSel('…on motor', [['body', 'body (fixed)'], ['shaft', 'shaft (turns)']], L.mode || 'body', v => { L.mode = v; A.save(); A.renderProps(); });
  if (part.type === 'gear') {
    const gears = others.filter(q => q.type === 'gear');
    mkSel('Meshes with', [['', '— none —'], ...gears.map(q => [q.id, `${q.name} (z=${q.p.z})`])], L.mesh || '', v => { L.mesh = v ? +v : null; A.save(); A.renderProps(); });
    if (L.mesh) { const o = byId(L.mesh); if (o) {
      const d = Math.hypot(o.p.x - part.p.x, o.p.y - part.p.y, o.p.zp - part.p.zp), want = part.p.m * (part.p.z + o.p.z) / 2;
      host.insertAdjacentHTML('beforeend', `<div class="info">ratio ${(o.p.z/part.p.z).toFixed(3)} (opposite direction) · centre distance ${d.toFixed(2)} mm, needed ${want.toFixed(2)} mm ${Math.abs(d - want) < 0.6 ? '✔' : '<span style="color:#ffb74d">— not meshing yet</span>'}</div>`); } }
  }
  if (par && isMotor(par) && L.mode === 'shaft' && jointOf(part)) {
    const row = document.createElement('div'); row.className = 'row'; row.style.margin = '6px 0';
    const b1 = document.createElement('button'), b2 = document.createElement('button');
    b1.textContent = '⌖ on shaft'; b1.title = 'put this part on the shaft, same axis'; b1.onclick = () => snap(part, par, false);
    b2.textContent = '⌖ as arm'; b2.title = 'start at the shaft tip, pointing sideways (crank / arm)'; b2.onclick = () => snap(part, par, true);
    row.append(b1, b2); host.appendChild(row);
  }
  if (part.type === 'disc' && part.p.thick > 1) {
    const l = document.createElement('label'); l.append('✂ cut at mm');
    const w = document.createElement('div'); w.className = 'num';
    const i = document.createElement('input'); i.type = 'number'; i.value = Math.round(part.p.thick / 2); const b = document.createElement('button'); b.textContent = 'cut'; b.style.padding = '0 6px';
    b.onclick = () => cut(part, parseFloat(i.value)); w.append(i, b); l.appendChild(w); host.appendChild(l);
  }
  if (isMotor(part)) {
    host.insertAdjacentHTML('beforeend', `<div class="info">Shaft axis and tip are computed from the model.<br>Needs <b>Rated V</b>, <b>Rated RPM</b> and <b>Supply V</b>${part.p.stall > 0 ? '' : '; <span style="color:#ffb74d">stall torque unknown → ideal speed (no load limit)</span>'}.</div>`);
  }
}

function snap(part, motor, asArm) {
  const Mm = A.poseMatrix(motor), Jm = jointOf(motor), Jc = jointOf(part);
  const pivotW = Jm.pivot.clone().applyMatrix4(Mm), a = Jm.axis.clone().transformDirection(Mm), tipW = Jm.tip.clone().applyMatrix4(Mm);
  const Mc = A.poseMatrix(part), qc = new THREE.Quaternion().setFromRotationMatrix(Mc), ca = Jc.axis.clone().transformDirection(Mc);
  let target = a.clone(), place = pivotW;
  if (asArm) { target = new THREE.Vector3().crossVectors(a, new THREE.Vector3(0, 0, 1)); if (target.lengthSq() < 1e-6) target.set(1, 0, 0); target.normalize(); place = tipW; }
  const qn = new THREE.Quaternion().setFromUnitVectors(ca, target).multiply(qc);
  const pos = place.clone().sub(Jc.pivot.clone().applyQuaternion(qn));
  const old = A.poseMatrix(part);
  A.setPose(part, new THREE.Matrix4().compose(pos, qn, new THREE.Vector3(1, 1, 1)));
  A.propagate(part, old); A.save(); A.renderProps();
  A.toast(asArm ? 'Arm placed at the shaft tip, pointing sideways' : 'Part placed on the shaft axis');
}

function cut(part, c) {
  const L = part.p.thick;
  if (!(c > 0.5 && c < L - 0.5)) return A.toast(`Cut position must be between 0.5 and ${(L - 0.5).toFixed(1)} mm`);
  const w = new THREE.Vector3(0, 0, 1).applyQuaternion(A.totalQuat(part)), pos = new THREE.Vector3(part.p.x, part.p.y, part.p.zp).addScaledVector(w, c);
  const n = A.addPart('disc', { ...part.p, thick: L - c, x: pos.x, y: pos.y, zp: pos.z });
  n.basis = part.basis; n.color = part.color; n.q = part.q ? part.q.slice() : undefined; n.name = part.name.replace(/ #\d+$/, '') + ' (cut)';
  n.link = { parent: part.id, mode: 'body' };            // the two halves stay joined; detach to separate them
  part.p.thick = c; A.rebuild(part); A.rebuild(n);
  A.select(n); A.save(); A.toast(`Cut: ${c} mm + ${(L - c).toFixed(1)} mm (joined — use “Attached to: free” to separate)`);
}

/* ================= simulation ================= */
let S = null, speedPref = 1;        // running state
function start() {
  const ps = A.parts(), M0 = new Map(), rel = new Map(), th = new Map(), om = new Map(), mass = new Map(), on = new Map();
  ps.forEach(p => M0.set(p.id, A.poseMatrix(p)));
  ps.forEach(p => { if (p.link && p.link.parent && M0.has(p.link.parent)) rel.set(p.id, M0.get(p.link.parent).clone().invert().multiply(M0.get(p.id))); });
  ps.filter(isMotor).forEach(m => { th.set(m.id, 0); om.set(m.id, 0); on.set(m.id, true); });
  const bank = window.bankApi;
  ps.forEach(p => { try { const c = bank && bank.partContext(p); if (c && c.mp) mass.set(p.id, { m: c.mass, com: new THREE.Vector3(...c.com), I: c.inertia }); } catch {} });
  S = { M0, rel, th, om, mass, on, running: true, t: 0, speed: speedPref, info: new Map(), axis0: new Map() };
  window.simRunning = true; hud();
}
function reset() {
  if (!S) return; S = null; window.simRunning = false;
  A.parts().forEach(p => A.applyPose(p)); hud();
}

function angleOf(p, th, depth = 0) {         // rotation (rad) of p about its own axis, from the motors / gears it is linked to
  if (depth > 24 || !jointOf(p)) return 0;
  const L = p.link; if (!L) return 0;
  const par = (a, b) => { const c = axisW(a, S.M0.get(a.id)).dot(axisW(b, S.M0.get(b.id))); return Math.abs(Math.abs(c) - 1) < 0.05 ? Math.sign(c) : 0; };
  if (L.mesh && p.type === 'gear') { const o = byId(L.mesh); if (!o || o.type !== 'gear') return 0; return -(o.p.z / p.p.z) * angleOf(o, th, depth + 1) * par(o, p); }
  if (L.parent) { const P = byId(L.parent); if (!P || !jointOf(P)) return 0;
    let a = 0; if (isMotor(P) && L.mode === 'shaft') a += (th.get(P.id) || 0) * par(P, p);
    return a + angleOf(P, th, depth + 1) * par(P, p); }
  return 0;
}
function worldOf(p, th, memo) {
  if (memo.has(p.id)) return memo.get(p.id);
  const L = p.link; let base = S.M0.get(p.id);
  if (L && L.parent && S.rel.has(p.id)) {
    const P = byId(L.parent); const MP = worldOf(P, th, memo);
    base = isMotor(P) && L.mode === 'shaft'
      ? (() => { const J = jointOf(P); return MP.clone().multiply(rotAbout(J.pivot, J.axis, th.get(P.id) || 0)).multiply(S.rel.get(p.id)); })()
      : MP.clone().multiply(S.rel.get(p.id));
  }
  let M = base;
  if (L && L.mesh && p.type === 'gear') { const J = jointOf(p); M = base.clone().multiply(rotAbout(J.pivot, J.axis, angleOf(p, th))); }
  memo.set(p.id, M); return M;
}
function allWorld(th) { const memo = new Map(); A.parts().forEach(p => worldOf(p, th, memo)); return memo; }

function loadOn(m) {                          // effective inertia and generalised gravity torque seen by motor m's shaft
  const d = 1e-3, th0 = S.th, W0 = allWorld(th0), th1 = new Map(th0);
  th1.set(m.id, (th0.get(m.id) || 0) + d);
  const W1 = allWorld(th1);
  let J = 0, Q = 0, n = 0; const gv = g_vec();
  for (const p of A.parts()) {
    const a = W0.get(p.id), b = W1.get(p.id), md = S.mass.get(p.id); if (!md || p === m) continue;
    if (a.equals(b) || a.elements.every((x, i) => Math.abs(x - b.elements[i]) < 1e-12)) continue;
    n++;
    const c0 = md.com.clone().applyMatrix4(a), c1 = md.com.clone().applyMatrix4(b);
    const v = c1.sub(c0).multiplyScalar(1e-3 / d);                                  // m per rad
    const q0 = new THREE.Quaternion().setFromRotationMatrix(a), q1 = new THREE.Quaternion().setFromRotationMatrix(b);
    const dq = q1.multiply(q0.clone().invert()); if (dq.w < 0) { dq.x *= -1; dq.y *= -1; dq.z *= -1; dq.w *= -1; }
    const w = new THREE.Vector3(dq.x, dq.y, dq.z).multiplyScalar(2 / d);            // rad per rad
    const R = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q0)), Rt = R.clone().transpose();
    const I = md.I, Im = new THREE.Matrix3().set(I[0], I[3], I[4], I[3], I[1], I[5], I[4], I[5], I[2]);
    const Iw = R.clone().multiply(Im).multiply(Rt), Iwv = w.clone().applyMatrix3(Iw);
    J += w.dot(Iwv) + md.m * v.lengthSq(); Q += md.m * gv.dot(v);
  }
  return { J, Q, n };
}

function step(dt) {
  for (const m of A.parts().filter(isMotor)) {
    const P = m.p, info = { status: '' };
    const Vr = P.volt, rpm = P.rpm, Vin = (P.vin ?? Vr), on = S.on.get(m.id);
    const { J, Q, n } = loadOn(m); info.J = J; info.Q = Q; info.bodies = n;
    let w = S.om.get(m.id) || 0;
    if (!(Vr > 0 && rpm > 0)) { info.status = 'enter Rated V and Rated RPM'; w = 0; }
    else {
      const sw = (P.sweep || 0) * Math.PI / 180, thN = S.th.get(m.id) || 0;       // joint limit: bounce between +-sweep
      if (sw > 0) { if (thN >= sw && (m.simDir || 1) > 0) m.simDir = -1; else if (thN <= -sw && (m.simDir || 1) < 0) m.simDir = 1; }
      const w0 = (on ? 1 : 0) * (m.simDir || 1) * rpm * (Vin / Vr) * 2 * Math.PI / 60, Ts = (P.stall || 0) * (Vin / Vr);
      if (Ts > 0) {
        const Jt = Math.max(J, 1e-9), k = Math.abs(w0) > 1e-9 ? Ts / Math.abs(w0) : 0;           // T = Ts - k w
        w = (w + dt * ((on ? Ts * Math.sign(w0 || 1) : 0) + Q) / Jt) / (1 + dt * (on ? k : 1e-3) / Jt);
        info.status = on ? (Math.abs(Q) >= Ts * 0.98 && Math.abs(w) < 0.05 * Math.abs(w0) ? '⚠ stalled: load torque ≥ stall torque' : 'running') : 'off';
      } else { w += (w0 - w) * Math.min(1, dt / 0.12); info.status = on ? 'running (ideal: no torque limit set)' : 'off'; }
    }
    S.om.set(m.id, w); S.th.set(m.id, (S.th.get(m.id) || 0) + w * dt); info.w = w; S.info.set(m.id, info);
  }
}
function applyWorld() {
  const W = allWorld(S.th), pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  A.parts().forEach(p => { W.get(p.id).decompose(pos, q, sc); p.mesh.position.copy(pos); p.mesh.quaternion.copy(q); });
}
let last = 0, hudT = 0;
function loop(t) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  if (!S || !S.running) return;
  const sub = 4, h = dt * S.speed / sub;
  for (let i = 0; i < sub; i++) step(h);
  S.t += dt * S.speed; applyWorld();
  if (t - hudT > 120) { hudT = t; hud(); }
}

/* ================= HUD ================= */
let hudEl = null;
function hud() {
  if (!hudEl) return;
  const ms = A.parts().filter(isMotor);
  let h = `<div class="sh"><b>SIMULATION</b>` +
    `<button data-a="run">${S && S.running ? '⏸ pause' : '▶ run'}</button><button data-a="reset">⟲ reset</button>` +
    `<select data-a="speed"><option>0.25</option><option selected>1</option><option>4</option></select><span class="dim">× speed</span></div>`;
  if (S) h += `<div class="dim">t = ${S.t.toFixed(2)} s · editing is locked until reset</div>`;
  ms.forEach(m => {
    const i = S && S.info.get(m.id), rpm = i ? i.w * 60 / (2 * Math.PI) : 0;
    h += `<div class="mr"><label class="chk"><input type="checkbox" data-on="${m.id}" ${!S || S.on.get(m.id) ? 'checked' : ''}> ${m.name}</label>` +
      `<button data-dir="${m.id}" title="reverse">${(m.simDir || 1) > 0 ? '↻' : '↺'}</button>` + (i ? `<div class="dim">${rpm.toFixed(1)} rpm · J ${i.J.toExponential(2)} kg·m² · load ${i.Q.toExponential(2)} N·m · ${i.bodies} parts moved<br>${i.status}</div>` : '') + `</div>`;
  });
  if (!ms.length) h += '<div class="dim">add a motor, attach parts to its shaft, then run</div>';
  hudEl.innerHTML = h;
  hudEl.querySelector('[data-a=run]').onclick = () => { if (!S) start(); else S.running = !S.running; hud(); };
  hudEl.querySelector('[data-a=reset]').onclick = reset;
  const sp = hudEl.querySelector('[data-a=speed]'); sp.value = String(speedPref); sp.onchange = () => { speedPref = +sp.value; if (S) S.speed = speedPref; };
  hudEl.querySelectorAll('[data-on]').forEach(c => c.onchange = () => { if (S) S.on.set(+c.dataset.on, c.checked); });
  hudEl.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => { const m = byId(+b.dataset.dir); m.simDir = -(m.simDir || 1); hud(); });
}

export function init(api) {
  A = api; THREE = api.THREE;
  const css = document.createElement('style');
  css.textContent = `#simhud{position:absolute;right:10px;top:10px;width:300px;background:rgba(10,17,25,.92);border:1px solid var(--line);padding:8px;font-size:12px;z-index:5}
  #simhud .sh{display:flex;gap:6px;align-items:center;margin-bottom:4px} #simhud button{padding:3px 8px} #simhud select{background:#050a10;color:var(--c);border:1px solid var(--line);font:inherit}
  #simhud .dim{color:var(--dim)} #simhud .mr{border-top:1px solid var(--line);margin-top:6px;padding-top:4px} #simhud .chk{display:inline-block;margin-right:8px;color:var(--txt)} #simhud input[type=checkbox]{width:auto}`;
  document.head.appendChild(css);
  hudEl = document.createElement('div'); hudEl.id = 'simhud'; document.getElementById('view').appendChild(hudEl);
  window.simPanel = panel; window.simApi = { A, THREE, applyWorld, start, reset, step, loadOn, allWorld, jointOf, snap, cut, state: () => S };
  hud(); requestAnimationFrame(loop);
  let sig = ''; setInterval(() => { if (S) return; const s2 = A.parts().filter(isMotor).map(m => m.id + m.name).join('|'); if (s2 !== sig) { sig = s2; hud(); } }, 800);   // refresh the motor list when it changes
  A.renderProps();
}
