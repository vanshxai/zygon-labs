// Zygon Forge on a project copy: move, turn, resize or remove parts, add gears and shafts, pick materials,
// run the data bank formulas on them (shown written out), drive a part with a motor and export it.
import * as T from 'three';
import {STLExporter} from 'three/addons/exporters/STLExporter.js';
import {massProps} from './forge/bank.js';
import {TYPES, buildGeometry} from './forge/shapes.js';

let katex = null;                                                               // formulas are typeset from LaTeX
import('https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.mjs').then(m => katex = m.default).catch(() => {});

const NONE = [0,0,0, 0,0,0, 1];                       // moved x y z (mm), turned x y z (degrees), scale
const MOTORS = {'12 V gearmotor, 65 rpm':{rpm:65, stall:0}, 'TT motor, 100 rpm (rating assumed)':{rpm:100, stall:.078}};
const el = (tag, props={}, ...kids) => {const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e};
const button = (text, onclick, className='') => el('button', {textContent:text, onclick, className});
const select = (entries, value, onchange) => el('select', {onchange:e => onchange(e.target.value)}, ...entries.map(([k,n]) => new Option(n, k, false, k==value)));
const number = (label, value, oninput, step=1) => el('label', {}, label, el('input', {type:'number', step, value:+(+value).toFixed(3), onchange:e => {const v = parseFloat(e.target.value); if (!isNaN(v)) oninput(v)}}));
const show = v => !isFinite(v) ? String(v) : v && (Math.abs(v)>=1e5 || Math.abs(v)<1e-3) ? v.toExponential(3) : String(+v.toPrecision(5));
const num = v => show(v).replace(/e\+?(-?\d+)/, '\\times10^{$1}');              // a number, in LaTeX
const symbol = /\\vv\{(\w+)\}\{((?:[^{}]|\{[^{}]*\})*)\}/g;
export function written(tex, node=el('div', {className:'hand'})) {
  if (katex) katex.render(tex.replace(symbol,'$2'), node, {throwOnError:false, displayMode:true}); else node.textContent = tex.replace(symbol,'$2');
  return node;
}

// where a part stands: its change on top of its own place (and pushed out from the middle when exploded)
export function pose(p, rec, k=0, middle, spin) {
  const [x,y,z,rx,ry,rz,s] = rec||NONE;
  if (!p.mid) {p.mesh.geometry.computeBoundingBox(); p.mid = p.mesh.geometry.boundingBox.getCenter(new T.Vector3())}
  p.home ||= p.mesh.position.clone();
  const d = Math.PI/180, q = new T.Quaternion().setFromEuler(new T.Euler(rx*d, ry*d, rz*d));
  if (spin) q.multiply(spin);                                                    // it turns about its own middle
  p.mesh.quaternion.copy(q); p.mesh.scale.setScalar(s);
  p.mesh.position.copy(p.mid).multiplyScalar(-s).applyQuaternion(q).add(p.mid).add(p.home).add(new T.Vector3(x,y,z));
  if (k && middle) p.mesh.position.addScaledVector(p.mid.clone().sub(middle), k*1.8);
}

// a Forge part (gear, shaft, plate, pen sketch) as a mesh in the object's own millimetres
export function added(rec, material) {
  const g = buildGeometry({type:rec.type, p:{...TYPES[rec.type].def, ...rec.p}, pts:rec.pts}).center();
  const n = g.attributes.position.count, m = material.clone();
  g.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(n*3).fill(.85), 3)); m.color.set(0xd9a441);
  const mesh = new T.Mesh(g, m); mesh.userData.added = rec.id;
  const name = `${TYPES[rec.type].label} (added ${rec.id})`;
  return {name, label:name, kind:'added by you', cm3:+((massProps(g)?.V||0)/1000).toFixed(3), mesh, added:rec};
}

export function forgeTools({db, redraw}) {
  let spin = null, formula = null;
  const modOf = (spec, p) => spec.mods.p[p.key] || NONE;
  const materialOf = (spec, p) => spec.mods.mat[p.key] || 'steel_mild';
  const set = (cur, p, i, v) => {const rec = [...modOf(cur.spec,p)]; rec[i] = v; cur.spec.mods.p[p.key] = rec; cur.layout(); cur.spec.save()};
  const facts = (spec, p) => {                                                    // numbers of the part as it is now, SI
    const m = db.materials[materialOf(spec,p)], s = modOf(spec,p)[6], mp = massProps(p.mesh.geometry);
    if (!mp) return {m, q:{}, I:null, size:null};
    const Vol = mp.V*1e-9*s**3, mass = Vol*m.rho, size = mp.size.map(v => v*s), I = mp.I.map(v => v*1e-15*s**5*m.rho);
    return {m, I, size, q:{rho:m.rho, E:m.E*1e9, G:m.G*1e9, nu:m.nu, Sy:m.Sy*1e6, Su:m.Su*1e6, kth:m.kth, cp:m.cp, alpha:m.alpha*1e-6, Vol, m:mass, W:mass*9.80665, L:Math.max(...size)/1000}};
  };

  function add(cur, type, extra={}, rec0) {                                       // a new part beside the picked one
    const {spec} = cur, p = cur.picked, id = Math.max(0, ...spec.mods.add.map(a => a.id), ...spec.mods.take.map(a => a.id))+1;
    const at = p ? p.mid.clone().add(p.mesh.position) : cur.middle.clone(), size = p ? p.mesh.geometry.boundingBox.getSize(new T.Vector3()).x : 40;
    const rec = {id, type, p:{...TYPES[type].def, ...(type=='gear' ? {m:Math.max(1, Math.round(size/22)), z:20} : {})}, ...extra};
    spec.mods.add.push(rec); spec.mods.p['a'+id] = rec0 || [+(at.x+size/2+(rec.p.m||2)*14).toFixed(1), +at.y.toFixed(1), +at.z.toFixed(1), 0,0,0, 1];
    cur.picked = spec.addMesh(rec); cur.refresh(); spec.save(); cur.rebuild();
  }
  function remove(cur, p=cur.picked) {
    if (!p) return;
    spin = null; cur.spec.remove(p); cur.picked = null; cur.refresh(false); cur.spec.save(); cur.rebuild();
  }

  function panel(cur) {                                                           // the card for the picked part
    const {spec} = cur, p = cur.picked;
    if (!p) return [el('div', {className:'card hint', textContent:'Tap a part with the pen or a finger. Drag it to move it. Drag empty space to look around.'})];
    const rec = modOf(spec,p), f = facts(spec,p), card = (...kids) => el('div', {className:'card'}, ...kids), out = [];
    out.push(card(el('b', {textContent:p.name}),
      el('div', {className:'grid'}, ...['move x','move y','move z','turn x','turn y','turn z'].map((n,i) => number(n, rec[i], v => set(cur,p,i,v), i<3 ? 1 : 5))),
      number('scale ×', rec[6], v => v>.01 && set(cur,p,6,v), .05),
      ...(p.added ? [el('div', {className:'grid'}, ...TYPES[p.added.type].fields.map(([k,n,min,step]) => number(n, p.added.p[k], v => {
        if (v<min) return; p.added.p[k] = v; spec.remesh(p); cur.refresh(false); spec.save(); cur.rebuild();
      }, step)))] : []),
      el('label', {}, 'material', select(Object.entries(db.materials).filter(([,m]) => m.rho).map(([k,m]) => [k,m.name]), materialOf(spec,p), v => {spec.mods.mat[p.key] = v; spec.save(); cur.rebuild()})),
      el('div', {className:'row'}, button('reset', () => {delete spec.mods.p[p.key]; delete spec.mods.mat[p.key]; cur.layout(); spec.save(); cur.rebuild()}), button('remove from copy', () => remove(cur), 'danger'))));
    if (f.size) out.push(card(el('b', {textContent:'what it weighs'}),
      el('div', {className:'dim', textContent:f.size.map(v => v.toFixed(1)).join(' × ')+' mm · '+f.m.name}),
      written(`m=\\rho V=${num(f.m.rho)}\\times${num(f.q.Vol)}=${num(f.q.m)}\\ \\mathrm{kg}`),
      written(`W=mg=${num(f.q.m)}\\times9.807=${num(f.q.W)}\\ \\mathrm{N}`),
      written(`I_z=${num(f.I[2])}\\ \\mathrm{kg\\,m^2}`),
      el('div', {className:'dim', textContent:[f.m.E && `stiffness ${f.m.E} GPa`, f.m.Sy && `yields at ${f.m.Sy} MPa`, f.m.T_m && `melts ${f.m.T_m} °C`].filter(Boolean).join(' · ')})));
    else out.push(card(el('div', {className:'dim', textContent:'This part is not a closed solid, so it has no mass data.'})));

    const motor = spin?.p==p ? spin : null;
    out.push(card(el('b', {textContent:'drive it with a motor'}), ...(!motor
      ? Object.entries(MOTORS).map(([name,m]) => button(name, () => {spin = {p, name, ...m, axis:'z', w:0, angle:0, work:0, at:performance.now()}; cur.rebuild()}))
      : [el('div', {textContent:motor.name}), el('label', {}, 'shaft along', select([['x','x'],['y','y'],['z','z']], motor.axis, v => {motor.axis = v; motor.w = motor.angle = motor.work = 0})),
        number('rpm', motor.rpm, v => motor.rpm = v), number('stall torque N·m', motor.stall, v => {motor.stall = v; cur.rebuild()}, .01),
        written(motor.stall>0 ? 'T=T_s\\left(1-\\frac{\\omega}{\\omega_0}\\right)' : '\\omega\\to\\omega_0\\quad\\text{(no load limit known)}'),
        cur.live = el('div'), button('stop the motor', () => {spin = null; cur.layout(); cur.rebuild()})])));

    const all = Object.entries(db.formulas).flatMap(([dom,list]) => list.map(x => [x.id, `${dom} · ${x.n}`, x])), chosen = all.find(x => x[0]==formula)?.[2];
    const work = card(el('b', {textContent:'data bank formulas'}), select([['','choose a formula…'], ...all.map(x => [x[0],x[1]])], formula||'', v => {formula = v; cur.rebuild()}));
    if (chosen) {
      const names = chosen.v.map(v => v.n), constants = Object.keys(db.constants).filter(k => !names.includes(k)), maths = ['sqrt','pow','exp','log','log10','sin','cos','tan','asin','acos','atan','atan2','abs','min','max','sinh','cosh','tanh'];
      const fn = new Function(...names, ...constants, 'PI', ...maths, `return (${chosen.e});`), vals = Object.fromEntries(chosen.v.map(v => [v.n, f.q[v.n] || v.d]));
      const lines = el('div'), unit = chosen.u=='-' ? '' : `\\ \\mathrm{${chosen.u.replace(/\./g,'\\,')}}`;
      const run = () => {
        const out = fn(...names.map(n => vals[n]), ...constants.map(k => db.constants[k].v), Math.PI, ...maths.map(n => Math[n]));
        const filled = chosen.tex.replace(symbol, (_,n,s) => n in vals ? `{${num(vals[n])}}` : n in db.constants ? `{${num(db.constants[n].v)}}` : s);
        lines.replaceChildren(written(chosen.tex), written('='+filled), written(`=${num(out)}${unit}`));
      };
      work.append(...chosen.v.map(v => number(`${v.n} [${v.u}]`, vals[v.n], x => {vals[v.n] = x; run()}, 'any')), lines); run();
    }
    out.push(work, button('export this part (STL)', () => {
      const copy = p.mesh.clone(false); copy.position.set(0,0,0); copy.updateMatrixWorld(true);
      const a = el('a', {href:URL.createObjectURL(new Blob([new STLExporter().parse(copy, {binary:true})])), download:p.name.replace(/[^\w-]+/g,'_')+'.stl'}); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }));
    if (spec.home.fullForge && p.src?.from==spec.home.key) out.push(button('open in the full Forge', () => spec.home.fullForge(p.src.i, p.name, materialOf(spec,p))));
    return out;
  }

  let shown = 0;
  function tick(cur) {                                                            // the motor: torque falls off with speed, T = Ts (1 - w/w0)
    if (!spin || !cur.spec.parts.includes(spin.p)) return;
    const now = performance.now(), dt = Math.min(.05, (now-spin.at)/1000); spin.at = now;
    const f = facts(cur.spec, spin.p), J = Math.max(f.I?.['xyz'.indexOf(spin.axis)]||0, 1e-9), w0 = spin.rpm*2*Math.PI/60, before = spin.w;
    for (let i=0; i<20; i++) spin.w = spin.stall>0 && w0 ? (spin.w + dt/20*spin.stall/J)/(1 + dt/20*spin.stall/(J*w0)) : spin.w + (w0-spin.w)*Math.min(1, dt/20/.12);
    spin.work += J*(spin.w*spin.w - before*before)/2; spin.angle += spin.w*dt;
    const axis = new T.Vector3(spin.axis=='x'?1:0, spin.axis=='y'?1:0, spin.axis=='z'?1:0);
    pose(spin.p, modOf(cur.spec, spin.p), cur.k, cur.middle, new T.Quaternion().setFromAxisAngle(axis, spin.angle));
    if (cur.live && now-shown>200) {shown = now; cur.live.replaceChildren(
      written(`\\omega=${num(spin.w*60/(2*Math.PI))}\\ \\mathrm{rpm}`), written(`E=\\tfrac{1}{2}J\\omega^2=${num(J*spin.w**2/2)}\\ \\mathrm{J}`),
      el('div', {className:'dim', textContent:`motor has given ${show(spin.work)} J`}))}
    redraw();
  }
  return {panel, tick, add, remove, stop:() => spin = null, modOf, materialOf};
}
