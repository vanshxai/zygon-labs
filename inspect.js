// The tablet: the camera circles one object (drag, wheel or pinch). The "inspect" tab shows the real machine; the
// "Zygon Forge" tab shows a project copy of it as a blueprint, which you edit with the pen. The machine stays as it is.
import {pose, written} from './forgetools.js';
import {strokeShape} from './forgeproject.js';

export function inspector(T, {canvas, panel, dock, ink, materials, tools, shop, redraw, onClose, say, run}) {
  let cur = null;
  const centre = new T.Vector3(), ray = new T.Raycaster(), pointers = new Map(), plane = new T.Plane();
  const el = (tag, props={}, ...kids) => {const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e};
  const button = (text, onclick, className='') => el('button', {textContent:text, onclick, className});
  const meshes = o => {const out = []; o.traverse(m => m.isMesh && out.push(m)); return out};
  const grid = new T.Group();

  function open(spec) {                               // spec: {name, object, info, parts:[{name,cm3,mesh,toggle}], actions, text, explode, show, key}
    spec.show?.(true);
    cur = {tab:'inspect', yaw:.7, pitch:-.35, dist:0, tool:'move', solid:false, layout,
      rebuild:() => {build(); redraw()},
      refresh(list=true) {this.all = meshes(this.spec.object); for (const m of this.all) if (!this.base.has(m)) this.base.set(m, m.material.color.clone()); layout(); paint(); if (list) build()}};
    use(spec, true);
    panel.hidden = false; redraw();
  }
  function use(spec, fit) {                           // put this object (the machine, or a project copy of it) on the tablet
    spec.object.updateWorldMatrix(true,true);
    const box = spec.frame?.clone() || new T.Box3().setFromObject(spec.object), size = box.getSize(new T.Vector3());
    const radius = size.length()/2, all = meshes(spec.object);
    Object.assign(cur, {spec, box, radius, all, picked:null, ghost:false, material:'steel_mild', base:new Map(all.map(m => [m, m.material.color.clone()])), k:0, cutAt:1, axis:0, live:null});
    if (fit) {box.getCenter(centre); cur.dist = radius*2.6*Math.max(1, .8*innerHeight/innerWidth)}
    for (const p of spec.explode ? spec.parts : []) {              // direction of each part from the middle, in the model's own units
      p.mesh.geometry.computeBoundingBox(); p.mid ||= p.mesh.geometry.boundingBox.getCenter(new T.Vector3()); p.home ||= p.mesh.position.clone();
    }
    cur.middle = spec.explode ? spec.parts.reduce((a,p) => a.add(p.mid), new T.Vector3()).divideScalar(spec.parts.length||1) : null;
    grid.clear();
    if (spec.blue) {                                                // the drafting floor of Zygon Forge
      const g = new T.GridHelper(radius*6, 48, 0x1c6b7a, 0x0d2a33); g.position.set(centre.x, box.min.y-radius*.02, centre.z); g.raycast = () => {}; grid.add(g);
      paint();
    }
    document.body.classList.toggle('forging', !!spec.blue);
    if (spec.explode) layout();
    build(); redraw();
  }
  let busy = false;
  async function swap(make, fit) {                    // machine <-> project, or one project for another
    if (busy) return; busy = true;
    try {
      say('opening the drawing…'); const next = await make(); if (!cur || !next) {next?.dispose?.(); return}
      const was = cur.spec; tools.stop(); settle();
      if (was.blue) was.dispose(); else was.model.visible = false;
      cur.tab = next.blue ? 'forge' : 'inspect'; if (!next.blue) next.model.visible = true;
      use(next, fit || !was.frame || !next.frame); say('');
    } catch (e) {say(e.message)} finally {busy = false}
  }
  const project = rec => swap(() => shop.open(home(), rec));
  const home = () => cur.spec.blue ? cur.spec.home : cur.spec;

  function settle() {                                 // leave the object as it was found
    if (!cur.spec.explode || cur.spec.blue) return;
    cur.k = 0;
    for (const p of cur.spec.parts) pose(p), p.mesh.visible = true;
    cur.all.forEach(m => {m.material.clippingPlanes = null; m.material.transparent = false; m.material.opacity = 1; m.material.depthWrite = true; m.material.needsUpdate = true; m.material.color.copy(cur.base.get(m))});
  }

  const slider = (label, value, oninput) => el('label', {}, label, el('input', {type:'range', min:0, max:1, step:.01, value, oninput:e => oninput(+e.target.value)}));
  const card = (...kids) => el('div', {className:'card'}, ...kids);
  function partList() {                               // parts grouped by what they are
    const groups = new Map();
    for (const p of cur.spec.parts) {const k = p.kind||''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p)}
    const row = p => {
      const r = el('div', {className:'part'}, button(p.label||p.name, () => pick(p)));
      if (p.toggle) r.append(button(p.toggle.off ? 'put back' : 'take off', () => {p.toggle.run(); build(); redraw()}));
      p.row = r; return r;
    };
    return el('div', {className:'parts'}, ...[...groups].sort((a,b) => b[1].length-a[1].length).flatMap(([kind,list]) => !kind || list.length==cur.spec.parts.length ? list.map(row) : [
      el('details', {open:!!list.includes(cur.picked)}, el('summary', {}, kind, el('span', {textContent:list.length})), ...list.map(row))]));
  }
  function build() {
    const {spec} = cur, forging = !!spec.blue;
    cur.live = null; cur.detail = null; cur.run = null;
    const kids = [el('div', {className:'title'}, el('b', {textContent:forging ? 'ZYGON FORGE' : spec.name}), button('Done', close, 'done'))];
    if (home().key) kids.push(el('div', {className:'tabs'},
      button('Inspect', () => forging && swap(() => Promise.resolve(spec.home)), forging ? '' : 'on'),
      button('Zygon Forge', () => !forging && project(shop.current(spec)), forging ? 'on' : '')));
    const view = () => card(slider('explode', cur.k, explode), ...cutter());
    if (forging) kids.push(...(cur.picked ? [...tools.panel(cur), ...projectCard(), view()] : [...projectCard(), view(), ...tools.panel(cur)]));
    else {
      if (spec.machine) kids.push(...machineCards(spec.machine));
      if (spec.info) kids.push(el('div', {className:'dim', textContent:spec.info}));
      if (spec.explode) kids.push(card(slider('explode', cur.k, explode), ...cutter(),
          el('label', {}, 'see through the rest', el('input', {type:'checkbox', checked:cur.ghost, onchange:e => {cur.ghost = e.target.checked; paint()}}))),
        card(el('label', {}, 'if made of', el('select', {onchange:e => {cur.material = e.target.value; detail()}}, ...Object.entries(materials).filter(([,m]) => m.rho).map(([k,m]) => new Option(m.name, k, false, k==cur.material)))),
          cur.detail = el('div', {className:'detail'}),
          el('div', {className:'row'}, button('only this', () => isolate(true)), button('hide it', () => {if (cur.picked) cur.picked.mesh.visible = false; redraw()}), button('show all', () => isolate(false)))));
      if (spec.forge && !spec.explode) kids.push(button('open picked part in Zygon Forge', () => cur.picked ? spec.forge(cur.picked, cur.material) : alert('Pick a part first.')));
      for (const a of spec.actions||[]) kids.push(button(a.label(), () => {a.run(); build(); redraw()}));
      if (spec.text) kids.push(cur.live = el('pre'));
    }
    kids.push(el('div', {className:'dim', textContent:`${spec.parts.length} parts${spec.parts.some(p => p.cad) ? ' · named from their shape, the CAD file gives them no names' : ''}`}), partList());
    if (!forging) kids.push(...(spec.more||[]).map(a => button(a.label, () => {close(); a.run()})));
    const top = panel.scrollTop; panel.replaceChildren(...kids); panel.scrollTop = top; detail(); tooldock();
    cur.picked?.row?.classList.add('on');
  }
  function machineCards(m) {                         // start it, work the controls, read the numbers and the formulas
    const s = m.s, sliders = m.controls.map(c => {
      const value = el('b', {textContent:''}), shown = () => value.textContent = `${s[c.key].toFixed(c.digits)} ${c.unit}`; shown();
      return el('label', {className:'ctl'}, el('span', {}, c.label, value), el('input', {type:'range', min:c.min, max:c.max, step:c.step, value:s[c.key], oninput:e => {s[c.key] = +e.target.value; shown(); run(m)}}));
    });
    cur.run = {m, readout:el('pre', {textContent:m.read()}), math:el('div', {className:'math'}), at:0};
    math();
    const power = button(s.on ? '■ Stop' : '▶ Start', () => {m.start(!s.on); power.textContent = s.on ? '■ Stop' : '▶ Start'; run(m); paint()}, 'power');
    const see = el('label', {}, 'cut-away while running', el('input', {type:'checkbox', checked:s.xray, onchange:e => {s.xray = e.target.checked; run(m); paint()}}));
    return [card(power, ...sliders, see, cur.run.readout), card(cur.run.math)];
  }
  function math() {cur.run.math.replaceChildren(...cur.run.m.formulas().map(t => written(t)))}
  const cutter = () => !cur.spec.explode ? [] : [slider('section cut', cur.cutAt, v => cut(cur.axis, v)),
    el('select', {onchange:e => {cur.axis = +e.target.value; cut(cur.axis, cur.cutAt)}}, ...['cut along length (x)','cut from the top (y)','cut from the side (z)'].map((t,i) => new Option(t,i,false,i==cur.axis)))];
  function projectCard() {
    const {spec} = cur, others = shop.list().filter(p => p.id!=spec.project.id), all = [spec.project, ...others];
    const out = [card(el('div', {className:'dim', textContent:'project · the machine itself stays as it is'}),
      el('input', {className:'name', value:spec.name, onchange:e => {spec.name = e.target.value.trim()||spec.name; spec.save(); build()}}),
      el('select', {onchange:e => project(shop.list().find(p => p.id==e.target.value) || spec.project)}, ...all.map(p => new Option('📁 '+(p.id==spec.project.id ? spec.name : p.name), p.id))),
      el('div', {className:'row'}, button('new copy', () => fresh(false)), button('new empty', () => fresh(true)),
        button('delete', () => {if (confirm(`Delete the project "${spec.name}"? The machine stays.`)) {shop.remove(spec.project.id); project(shop.current(spec.home))}}, 'danger')),
      button('save to a folder on this computer', () => shop.exportTo(spec).then(say).catch(() => {})))];
    if (cur.picked && others.length) out.push(card(el('label', {}, 'copy this part into', el('select', {onchange:e => {
      const rec = shop.take(e.target.value, cur.picked, {rec:[...tools.modOf(spec,cur.picked)], mat:spec.mods.mat[cur.picked.key]});
      if (rec) say(`copied into "${rec.name}"`); e.target.value = '';
    }}, new Option('choose a project…',''), ...others.map(p => new Option(p.name, p.id))))));
    return out;
  }
  function fresh(empty) {const rec = shop.create(cur.spec.home, empty); project(rec).then(() => cur?.spec.blue && cur.spec.save())}

  const TOOLS = [['move','✥','Move'],['turn','⟳','Turn'],['scale','⤢','Size'],['sketch','✎','Draw'],['erase','⌫','Erase'],null,['gear','⚙','Gear'],['disc','◉','Shaft'],['plate','▭','Plate'],null,['undo','↶','Undo'],['solid','◧','Solid']];
  function tooldock() {
    dock.replaceChildren(...(!cur.spec.blue ? [] : TOOLS.map(t => {
      if (!t) return el('hr');
      const [id,icon,name] = t, on = cur.tool==id || (id=='solid' && cur.solid);
      return el('button', {className:on ? 'on' : '', onclick:() => {
        if (['gear','disc','plate'].includes(id)) return tools.add(cur, id);
        if (id=='undo') return undo();
        if (id=='solid') {cur.solid = !cur.solid; paint(); return tooldock()}
        cur.tool = id; tooldock(); if (id=='sketch') say('draw a closed shape with the pen: circles and rectangles snap');
      }}, el('b', {textContent:icon}), el('span', {textContent:name}));
    })));
  }
  const undo = () => cur.spec.history.length ? swap(() => cur.spec.undo()) : say('nothing to undo');

  function layout() {for (const p of cur.spec.parts) pose(p, cur.spec.mods && tools.modOf(cur.spec,p)); cur.spec.animate?.();
    if (cur.k && cur.middle) for (const p of cur.spec.parts) p.mesh.position.addScaledVector(p.mid.clone().sub(cur.middle), cur.k*1.8);
    redraw()}
  function explode(k) {cur.k = k; layout()}
  function cut(axis, v) {                             // a real section: everything past the plane is not drawn
    cur.cutAt = v;
    const n = new T.Vector3(axis==0?-1:0, axis==1?-1:0, axis==2?-1:0).applyQuaternion(cur.spec.object.getWorldQuaternion(new T.Quaternion()));
    const half = cur.box.getSize(new T.Vector3()).dot(new T.Vector3(Math.abs(n.x),Math.abs(n.y),Math.abs(n.z)))/2;
    plane.setFromNormalAndCoplanarPoint(n, cur.box.getCenter(new T.Vector3()).addScaledVector(n, half*(v*2.04-1.02)));
    const planes = v<1 ? [plane] : null;
    cur.all.forEach(m => {m.material.clippingPlanes = planes; m.material.needsUpdate = true});
    if (cur.spec.edge) {cur.spec.edge.clippingPlanes = planes; cur.spec.edge.needsUpdate = true}
    redraw();
  }
  function pick(p) {
    cur.picked = p; paint(); detail();
    if (cur.spec.blue) return build(), panel.scrollTop = 0;
    cur.spec.parts.forEach(q => q.row?.classList.toggle('on', q==p));
    if (p.row) {p.row.closest('details')?.setAttribute('open',''); p.row.scrollIntoView({block:'nearest'})}
  }
  function paint() {
    const chosen = cur.picked ? new Set(meshes(cur.picked.mesh)) : new Set(), blue = cur.spec.blue;
    const mach = !blue && cur.spec.machine, index = mach && new Map(cur.spec.parts.map((p,i) => [p.mesh,i]));
    for (const m of cur.all) {
      const look = mach && index.has(m) ? cur.spec.look(index.get(m)) : null;
      const on = chosen.has(m), faded = !on && (cur.ghost || !!(look && mach.s.on && mach.s.xray && !look.moving)), mat = m.material;
      if (blue) {mat.color.set(on ? 0xffb347 : cur.solid ? 0x1b6f8c : 0x0b5c74); mat.opacity = on ? .7 : cur.solid ? 1 : .14; mat.transparent = mat.opacity<1; mat.depthWrite = !mat.transparent}
      else {mat.color.copy(cur.base.get(m)); if (look?.tint) mat.color.multiply(new T.Color(...look.tint)); if (on) mat.color.lerp(new T.Color(1,.45,0), .75); mat.transparent = faded; mat.opacity = faded ? .08 : 1; mat.depthWrite = !faded}
      mat.needsUpdate = true;
    }
    redraw();
  }
  function isolate(only) {cur.spec.parts.forEach(p => p.mesh.visible = !only || !cur.picked || p==cur.picked); redraw()}
  function detail() {
    if (!cur.detail) return;
    const m = materials[cur.material], kg = cm3 => (cm3*m.rho/1e6).toPrecision(3)+' kg', p = cur.picked, total = cur.spec.parts.reduce((a,q) => a+(q.cm3||0), 0);
    const facts = [m.E && `stiffness ${m.E} GPa`, m.Sy && `yields at ${m.Sy} MPa`, m.T_m ? `melts ${m.T_m} °C` : m.T_max && `use up to ${m.T_max} °C`].filter(Boolean).join(' · ');
    cur.detail.textContent = (p ? `${p.name}\n${p.cm3} cm3 · ${kg(p.cm3)}\n` : 'tap a part to pick it\n') + `whole: ${total.toFixed(0)} cm3 · ${kg(total)}\n${facts}`;
  }

  function close() {
    if (!cur) return;
    tools.stop(); settle();
    if (cur.spec.blue) {cur.spec.dispose(); cur.spec.home.model.visible = true}
    else cur.all.forEach(m => m.material.color.copy(cur.base.get(m)));
    home().show?.(false); cur = null; panel.hidden = true; panel.replaceChildren(); dock.replaceChildren(); grid.clear();
    document.body.classList.remove('forging'); cam_?.clearViewOffset(); say(''); onClose(); redraw();
  }

  function camera(cam) {                              // circle the object
    const c = Math.cos(cur.pitch);
    cam.position.set(centre.x+Math.sin(cur.yaw)*c*cur.dist, centre.y-Math.sin(cur.pitch)*cur.dist, centre.z+Math.cos(cur.yaw)*c*cur.dist);
    cam.lookAt(centre);
    const under = panel.offsetWidth > innerWidth*.7 ? panel.offsetHeight/2 : 0;          // panel along the bottom: the object sits above it
    if (under) cam.setViewOffset(innerWidth, innerHeight, 0, under, innerWidth, innerHeight); else if (cam.view?.enabled) cam.clearViewOffset();
    const near = Math.max(.002, cur.radius/50); if (cam.near!=near) {cam.near = near; cam.updateProjectionMatrix()}
  }

  // ---- the pen: tap picks, drag works the chosen tool, drag on empty space looks around, barrel button pans
  let cam_ = null, moved = 0, drag = null, stroke = null;
  const zoom = f => {cur.dist = T.MathUtils.clamp(cur.dist*f, cur.radius*.2, cur.radius*8); redraw()};
  const hitAt = e => {
    ray.setFromCamera({x:e.clientX/innerWidth*2-1, y:1-e.clientY/innerHeight*2}, cam_);
    for (const hit of ray.intersectObject(cur.spec.object, true)) {
      const m = hit.object.material;
      if (!hit.object.visible || (!cur.spec.blue && m.opacity<1) || m.clippingPlanes?.some(p => p.distanceToPoint(hit.point)<0)) continue;
      const part = cur.spec.parts.find(q => meshes(q.mesh).includes(hit.object)); if (part) return {part, point:hit.point};
    }
  };
  function sketched(points) {                         // the stroke, laid on a plane facing you through the picked part
    const root = cur.picked?.mesh.parent || cur.spec.object.children[0];
    const at = cur.picked ? cur.picked.mesh.localToWorld(cur.picked.mid.clone()) : centre.clone();
    const facing = new T.Plane().setFromNormalAndCoplanarPoint(cam_.getWorldDirection(new T.Vector3()).negate(), at);
    const right = new T.Vector3().setFromMatrixColumn(cam_.matrixWorld,0), up = new T.Vector3().setFromMatrixColumn(cam_.matrixWorld,1), unit = root.getWorldScale(new T.Vector3()).x;
    const flat = [];
    for (const [x,y] of points) {
      ray.setFromCamera({x:x/innerWidth*2-1, y:1-y/innerHeight*2}, cam_); const w = ray.ray.intersectPlane(facing, new T.Vector3()); if (!w) return;
      w.sub(at); flat.push([w.dot(right)/unit, w.dot(up)/unit]);
    }
    const shape = strokeShape(flat); if (!shape) return say('not closed: end the line near where it began');
    let pts = shape.pts; if (T.ShapeUtils.isClockWise(pts.map(p => new T.Vector2(...p)))) pts = pts.slice().reverse();
    const mid = [0,1].map(i => (Math.min(...pts.map(p => p[i]))+Math.max(...pts.map(p => p[i])))/2); pts = pts.map(p => [+(p[0]-mid[0]).toFixed(1), +(p[1]-mid[1]).toFixed(1)]);
    const world = at.clone().addScaledVector(right, mid[0]*unit).addScaledVector(up, mid[1]*unit), here = root.worldToLocal(world);
    const e = new T.Euler().setFromQuaternion(root.getWorldQuaternion(new T.Quaternion()).invert().multiply(cam_.getWorldQuaternion(new T.Quaternion()))), deg = v => +(v*180/Math.PI).toFixed(1);
    cur.picked = null; tools.add(cur, 'sketch', {pts}, [+here.x.toFixed(1), +here.y.toFixed(1), +here.z.toFixed(1), deg(e.x), deg(e.y), deg(e.z), 1]); say(`drawn: ${shape.what} mm`);
  }
  function drawInk() {
    const x = ink.getContext('2d'); if (ink.width!=innerWidth || ink.height!=innerHeight) {ink.width = innerWidth; ink.height = innerHeight}
    x.clearRect(0,0,ink.width,ink.height); if (!stroke) return;
    x.strokeStyle = '#00e5ff'; x.lineWidth = 2.5; x.shadowColor = '#00e5ff'; x.shadowBlur = 8; x.beginPath(); stroke.forEach(([a,b],i) => i ? x.lineTo(a,b) : x.moveTo(a,b)); x.stroke();
  }

  addEventListener('wheel', e => {if (cur && e.target==canvas) zoom(e.deltaY>0 ? 1.12 : .89)}, {passive:true});
  canvas.addEventListener('contextmenu', e => {if (cur) e.preventDefault()});
  canvas.addEventListener('pointerdown', e => {
    if (!cur || !cam_) return;
    pointers.set(e.pointerId, e); moved = 0; canvas.setPointerCapture(e.pointerId); drag = null;
    if (!cur.spec.blue || pointers.size>1) return;
    if (e.button==2 || e.button==1) return drag = {pan:true};
    const erasing = cur.tool=='erase' || e.button==5;             // the eraser end of the pen
    if (cur.tool=='sketch' && !erasing) return stroke = [[e.clientX, e.clientY]];
    const hit = hitAt(e); if (!hit) return;
    if (erasing) {pointers.delete(e.pointerId); return tools.remove(cur, hit.part)}
    if (cur.picked!=hit.part) pick(hit.part);
    const facing = new T.Plane().setFromNormalAndCoplanarPoint(cam_.getWorldDirection(new T.Vector3()), hit.point);
    drag = {part:hit.part, facing, from:hit.part.mesh.parent.worldToLocal(hit.point.clone()), rec:[...tools.modOf(cur.spec, hit.part)], x:e.clientX, y:e.clientY};
  });
  canvas.addEventListener('pointermove', e => {
    const last = pointers.get(e.pointerId); if (!cur || !last) return;
    const dx = e.clientX-last.clientX, dy = e.clientY-last.clientY; moved += Math.abs(dx)+Math.abs(dy);
    pointers.set(e.pointerId, e);
    if (pointers.size==2) {
      const other = [...pointers.values()].find(p => p.pointerId!=e.pointerId), far = q => Math.hypot(q.clientX-other.clientX, q.clientY-other.clientY);
      stroke = null; drawInk(); return zoom(far(last)/(far(e)||1));
    }
    if (stroke) {stroke.push([e.clientX, e.clientY]); return drawInk()}
    if (drag?.pan) {
      const k = cur.dist*2*Math.tan(cam_.fov*Math.PI/360)/innerHeight;
      centre.addScaledVector(new T.Vector3().setFromMatrixColumn(cam_.matrixWorld,0), -dx*k).addScaledVector(new T.Vector3().setFromMatrixColumn(cam_.matrixWorld,1), dy*k); return redraw();
    }
    if (drag) {
      if (moved<6) return;
      const rec = [...drag.rec], X = e.clientX-drag.x, Y = e.clientY-drag.y;
      if (cur.tool=='turn') {rec[4] = Math.round(rec[4]+X*.6); rec[3] = Math.round(rec[3]+Y*.6)}
      else if (cur.tool=='scale') rec[6] = +Math.max(.02, rec[6]*Math.exp(-Y*.01)).toFixed(3);
      else {
        ray.setFromCamera({x:e.clientX/innerWidth*2-1, y:1-e.clientY/innerHeight*2}, cam_);
        const at = ray.ray.intersectPlane(drag.facing, new T.Vector3()); if (!at) return;
        const d = drag.part.mesh.parent.worldToLocal(at).sub(drag.from); for (let i=0; i<3; i++) rec[i] = Math.round(rec[i]+d.getComponent(i));
      }
      cur.spec.mods.p[drag.part.key] = rec; drag.changed = true; return layout();
    }
    cur.yaw -= dx*.008; cur.pitch = T.MathUtils.clamp(cur.pitch-dy*.008, -1.5, 1.5); redraw();
  });
  canvas.addEventListener('pointerup', e => {
    const done = drag; drag = null;
    if (!pointers.delete(e.pointerId) || !cur || !cam_) return;
    if (stroke) {const s = stroke; stroke = null; drawInk(); return sketched(s)}
    if (done?.changed) {cur.spec.save(); return build()}
    if (moved>6 || done) return;
    const hit = hitAt(e); if (hit) pick(hit.part);
  });
  canvas.addEventListener('pointercancel', e => {pointers.delete(e.pointerId); drag = stroke = null; drawInk()});

  // ---- the tablet's own keys: the express keys you taught Zygon Forge, Delete and Ctrl+Z
  addEventListener('keydown', e => {
    if (!cur || /INPUT|SELECT/.test(document.activeElement?.tagName)) return;
    const combo = [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', e.metaKey && 'meta', e.code].filter(Boolean).join('+');
    let keys = {}; try {keys = JSON.parse(localStorage.getItem('forge-keys')||'{}')} catch {}
    if (combo==keys.zin || e.key=='+' || e.key=='=') {e.preventDefault(); return zoom(.9)}
    if (combo==keys.zout || e.key=='-') {e.preventDefault(); return zoom(1.12)}
    if (!cur.spec.blue) return;
    if (e.ctrlKey && e.code=='KeyZ') {e.preventDefault(); return undo()}
    if (e.code=='Delete' || e.code=='Backspace') tools.remove(cur);
  });

  return {open, close, camera:cam => {cam_ = cam; camera(cam)}, get spec() {return cur?.spec}, get blue() {return cur?.spec.blue ? {grid, object:cur.spec.object} : null},
          pick, get state() {return cur},
          tick(dt) {if (cur?.spec.blue) tools.tick(cur);
          const r = cur && !cur.spec.blue && cur.run;
          if (r && (r.m.s.on || r.m.s.w>0)) {
            layout();
            r.at += dt; if (r.at>.2) {r.at = 0; r.readout.textContent = r.m.read(); math(); paint()}
          } if (cur?.live && cur.spec.text) {const t = cur.spec.text(); if (cur.live.textContent!=t) cur.live.textContent = t}}};
}
