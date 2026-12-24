// Forge projects: a named copy you can change, built from parts of the machines. The machines themselves are never touched.
// Also here: names a person understands for CAD parts, the blueprint look, and turning a pen stroke into a shape.
import * as T from 'three';
import {STLExporter} from 'three/addons/exporters/STLExporter.js';
import {added, pose} from './forgetools.js';

// ---- what a part is, told from its shape: the engine files give every part the same name ("R9_Radial 7")
function axes(c) {                                                              // eigenvectors of a symmetric 3x3 (Jacobi)
  const v = [[1,0,0],[0,1,0],[0,0,1]];
  for (let n=0; n<24; n++) {
    let p = 0, q = 1; for (const [i,j] of [[0,2],[1,2]]) if (Math.abs(c[i][j])>Math.abs(c[p][q])) {p = i; q = j}
    if (Math.abs(c[p][q])<1e-12) break;
    const a = .5*Math.atan2(2*c[p][q], c[q][q]-c[p][p]), co = Math.cos(a), si = Math.sin(a);
    for (let k=0; k<3; k++) {const x = c[k][p], y = c[k][q]; c[k][p] = co*x-si*y; c[k][q] = si*x+co*y}
    for (let k=0; k<3; k++) {const x = c[p][k], y = c[q][k]; c[p][k] = co*x-si*y; c[q][k] = si*x+co*y}
    for (let k=0; k<3; k++) {const x = v[k][p], y = v[k][q]; v[k][p] = co*x-si*y; v[k][q] = si*x+co*y}
  }
  return [0,1,2].map(i => new T.Vector3(v[0][i],v[1][i],v[2][i]));
}
function shapeOf(g, cm3) {
  const at = g.attributes.position, step = Math.max(1, Math.floor(at.count/1500)), pts = [], mean = new T.Vector3();
  for (let i=0; i<at.count; i+=step) {const p = new T.Vector3().fromBufferAttribute(at,i); pts.push(p); mean.add(p)}
  mean.divideScalar(pts.length);
  const c = [[0,0,0],[0,0,0],[0,0,0]];
  for (const p of pts) {const d = [p.x-mean.x, p.y-mean.y, p.z-mean.z]; for (let i=0; i<3; i++) for (let j=0; j<3; j++) c[i][j] += d[i]*d[j]/pts.length}
  const span = axes(c).map(a => {let lo = 1e18, hi = -1e18; for (const p of pts) {const t = p.dot(a); lo = Math.min(lo,t); hi = Math.max(hi,t)} return hi-lo}).sort((a,b) => b-a);
  const [a,b,d] = span, fill = cm3*1000/Math.max(1e-9, a*b*d), n = v => v<10 ? +v.toFixed(1) : Math.round(v);
  const round = b/Math.max(d,1e-9)<1.18, disc = a/Math.max(b,1e-9)<1.18 && d<a*.4;
  if (a<9) return ['small fasteners and seals', `Ø${n(b)} × ${n(a)} mm`];
  if (disc) return fill<.4 ? ['rings, washers and gaskets', `Ø${n(a)} × ${n(d)} mm thick`] : ['discs, wheels and pulleys', `Ø${n(a)} × ${n(d)} mm thick`];
  if (round && a/b>2.6) return fill<.4 ? ['tubes and pipes', `Ø${n(b)} × ${n(a)} mm long`] : b<=16 ? ['bolts, pins and studs', `Ø${n(b)} × ${n(a)} mm`] : ['shafts and rods', `Ø${n(b)} × ${n(a)} mm long`];
  if (round) return fill<.4 ? ['bushes and collars', `Ø${n(b)} × ${n(a)} mm`] : ['round bodies (hubs, pistons)', `Ø${n(b)} × ${n(a)} mm`];
  if (d<b*.22) return ['plates, covers and brackets', `${n(a)} × ${n(b)} × ${n(d)} mm`];
  if (a/b>3.5) return fill<.2 ? ['hoses and curved pipes', `${n(a)} mm run`] : ['bars, rods and levers', `${n(a)} × ${n(b)} mm`];
  if (fill<.22) return ['shells and manifolds (hollow)', `${n(a)} × ${n(b)} × ${n(d)} mm`];
  return ['blocks and housings', `${n(a)} × ${n(b)} × ${n(d)} mm`];
}
// parts that already carry real names keep them; the others are named by kind, size and where they sit
export function nameParts(parts) {
  const stem = s => String(s).replace(/[ _:\-]*\d+$/,''), count = {};
  for (const p of parts) count[stem(p.name)] = (count[stem(p.name)]||0)+1;
  const all = new T.Box3(), mids = parts.map(p => {p.mesh.geometry.computeBoundingBox(); all.union(p.mesh.geometry.boundingBox); return p.mesh.geometry.boundingBox.getCenter(new T.Vector3())});
  const centre = all.getCenter(new T.Vector3()), size = all.getSize(new T.Vector3());
  parts.forEach((p,i) => {
    p.cad = p.name;
    if (parts.length<4 || count[stem(p.name)] < parts.length*.5) {p.name = p.name.replace(/Bi th\S*p/,'steel balls').replace(/^=>.*/,'body'); p.kind = stem(p.name)||'parts'; p.label = p.name; return}
    const [kind, dims] = shapeOf(p.mesh.geometry, p.cm3), d = mids[i].clone().sub(centre).divide(size);
    const where = [d.y>.17 ? 'top' : d.y<-.17 ? 'bottom' : '', d.z>.17 ? 'front' : d.z<-.17 ? 'back' : '', d.x>.17 ? 'right' : d.x<-.17 ? 'left' : ''].filter(Boolean).join(' ') || 'middle';
    p.kind = kind; p.label = `${dims} · ${where}`; p.name = `${kind.split(/[ ,]/)[0].replace(/s$/,'')} ${dims} (${where} #${i+1})`;
  });
}

// ---- the blueprint look of Zygon Forge: dim glass faces, cyan edges
const edgeCache = new WeakMap();
export function blueprint(mesh, edge) {
  mesh.material = new T.MeshBasicMaterial({color:0x0b5c74, transparent:true, opacity:.14, depthWrite:false, side:T.DoubleSide});
  let e = edgeCache.get(mesh.geometry); if (!e) edgeCache.set(mesh.geometry, e = new T.EdgesGeometry(mesh.geometry, 32));
  const lines = new T.LineSegments(e, edge); lines.raycast = () => {}; mesh.clear(); mesh.add(lines);
}

// ---- a pen stroke [[x,y]…] in mm becomes a circle, rectangle or polygon (same rules as Zygon Forge)
export function strokeShape(raw) {
  const xs = raw.map(p => p[0]), ys = raw.map(p => p[1]), lo = [Math.min(...xs), Math.min(...ys)], hi = [Math.max(...xs), Math.max(...ys)], diag = Math.hypot(hi[0]-lo[0], hi[1]-lo[1]);
  const gap = s => Math.hypot(s[0][0]-s.at(-1)[0], s[0][1]-s.at(-1)[1]);
  if (raw.length<6 || diag<3 || gap(raw)>diag*.3) return null;
  const c = [xs.reduce((a,b) => a+b)/xs.length, ys.reduce((a,b) => a+b)/ys.length], r = raw.map(p => Math.hypot(p[0]-c[0], p[1]-c[1])), mean = r.reduce((a,b) => a+b)/r.length;
  if (Math.sqrt(r.reduce((a,v) => a+(v-mean)**2, 0)/r.length)/mean<.12) return {pts:Array.from({length:48}, (_,i) => [c[0]+mean*Math.cos(i/48*2*Math.PI), c[1]+mean*Math.sin(i/48*2*Math.PI)]), what:`circle Ø${Math.round(2*mean)}`};
  const simple = (pts, eps) => {
    if (pts.length<3) return pts;
    const a = pts[0], b = pts.at(-1), L = Math.hypot(b[0]-a[0], b[1]-a[1])||1e-9; let far = 0, at = 0;
    for (let i=1; i<pts.length-1; i++) {const d = Math.abs((b[1]-a[1])*pts[i][0]-(b[0]-a[0])*pts[i][1]+b[0]*a[1]-b[1]*a[0])/L; if (d>far) {far = d; at = i}}
    return far<=eps ? [a,b] : [...simple(pts.slice(0,at+1),eps).slice(0,-1), ...simple(pts.slice(at),eps)];
  };
  let s = simple(raw, diag*.05); if (gap(s)<diag*.3) s = s.slice(0,-1);
  if (s.length==4) {
    const area = Math.abs(s.reduce((a,p,i) => {const q = s[(i+1)%4]; return a+p[0]*q[1]-q[0]*p[1]}, 0))/2;
    if (area>.8*(hi[0]-lo[0])*(hi[1]-lo[1])) return {pts:[lo,[hi[0],lo[1]],hi,[lo[0],hi[1]]], what:`rectangle ${Math.round(hi[0]-lo[0])} × ${Math.round(hi[1]-lo[1])}`};
  }
  return s.length<3 ? null : {pts:s, what:`${s.length}-sided shape`};
}

// ---- the projects folder. A project stores only what differs: which parts were removed, moved, added or brought from elsewhere
const zUp = key => /bikerack|pavilion/.test(key||'');
export function workshop({store, sources}) {
  const cache = new Map();
  const load = key => {                                                         // a machine's parts as they came, loaded once
    if (!cache.has(key)) cache.set(key, sources[key]().then(([list]) => {
      const parts = list.map(m => ({name:m.userData.part||m.name, cm3:m.userData.cm3||0, mesh:m})); nameParts(parts); return parts;
    }));
    return cache.get(key);
  };
  const blank = () => ({p:{}, add:[], mat:{}, del:[], take:[]});
  const list = () => store.all().sort((a,b) => a.name.localeCompare(b.name));
  function create(home, empty) {
    const n = list().filter(p => p.from==home.key && !p.base==!!empty).length+1;
    const rec = {id:Date.now().toString(36)+Math.random().toString(36).slice(2,5), from:home.key, base:empty ? null : home.key, name:`${home.name} ${empty ? 'new build' : 'copy'} ${n}`, mods:blank()};
    if (!empty && n==1) Object.assign(rec.mods, store.old(home.key));          // edits made on the machine before there were projects
    return rec;
  }
  function current(home) {
    const last = localStorage.getItem('zygon-proj:'+home.key);
    return list().find(p => p.id==last) || list().find(p => p.base==home.key) || create(home);
  }

  async function open(home, rec, history=[]) {                                  // the project as something the tablet can work on
    rec = structuredClone(rec); rec.mods = {...blank(), ...rec.mods};
    localStorage.setItem('zygon-proj:'+home.key, rec.id);
    const baseKey = rec.base || home.key, base = await load(baseKey);
    const root = new T.Group(), inner = new T.Group(); root.add(inner);
    root.scale.copy(home.model.scale); if (zUp(baseKey)) inner.rotation.x = -Math.PI/2;
    const edge = new T.LineBasicMaterial({color:0x00e5ff, transparent:true, opacity:.5}), plain = new T.MeshBasicMaterial();
    const parts = [];
    const put = (part, key, src) => {
      const mesh = part.added ? part.mesh : new T.Mesh(part.mesh.geometry, plain);
      blueprint(mesh, edge); inner.add(mesh);
      const p = {...part, mesh, key, src, mid:null, home:null}; parts.push(p); return p;
    };
    const addMesh = r => put(added(r, plain), 'a'+r.id);
    if (rec.base) base.forEach((p,i) => rec.mods.del.includes('b'+i) || put(p, 'b'+i, {from:rec.base, i}));
    // stand it where the machine stands, centred on the same point
    const whole = new T.Box3(); base.forEach(p => {p.mesh.geometry.computeBoundingBox(); whole.union(p.mesh.geometry.boundingBox)});
    home.body.add(root); root.position.set(0,0,0); root.updateWorldMatrix(true,true);
    const mid = inner.localToWorld(whole.getCenter(new T.Vector3()));
    root.position.copy(home.body.worldToLocal(home.centre.clone())).sub(home.body.worldToLocal(mid));
    for (const r of rec.mods.add) addMesh(r);
    for (const t of rec.mods.take) {
      const from = (await load(t.from))[t.i]; if (!from) continue;
      const p = put(from, 'x'+t.id, {from:t.from, i:t.i});
      if (!rec.mods.p[p.key]) {                                                 // newly brought in: stand it beside the middle
        p.mesh.geometry.computeBoundingBox();
        const d = whole.getCenter(new T.Vector3()).sub(p.mesh.geometry.boundingBox.getCenter(new T.Vector3()));
        rec.mods.p[p.key] = [Math.round(d.x+whole.getSize(new T.Vector3()).x*((t.id%5)-2)*.13), Math.round(d.y), Math.round(d.z), 0,0,0, 1];   // near the middle, in a row
      }
    }
    for (const p of parts) pose(p, rec.mods.p[p.key]);
    let last = JSON.stringify(rec.mods);
    const spec = {
      name:rec.name, project:rec, home, object:root, parts, blue:true, explode:true, edge, mods:rec.mods, history, frame:rec.base || !parts.length ? home.frame : null,     // a new build is framed on its own parts
      addMesh:r => addMesh(r),
      remove(p) {                                                               // out of the copy only
        if (p.added) rec.mods.add = rec.mods.add.filter(a => a.id!=p.added.id);
        else if (p.key[0]=='x') rec.mods.take = rec.mods.take.filter(t => 'x'+t.id!=p.key);
        else rec.mods.del.push(p.key);
        delete rec.mods.p[p.key]; delete rec.mods.mat[p.key]; inner.remove(p.mesh); parts.splice(parts.indexOf(p),1);
      },
      remesh(p) {const fresh = added(p.added, plain); p.mesh.geometry = fresh.mesh.geometry; p.cm3 = fresh.cm3; p.mid = null; blueprint(p.mesh, edge)},
      save() {
        const now = JSON.stringify(rec.mods); if (now!=last) {history.push(last); if (history.length>40) history.shift(); last = now}
        rec.name = spec.name; store.put(structuredClone(rec));
      },
      undo() {if (!history.length) return null; rec.mods = JSON.parse(history.pop()); store.put(rec); return open(home, rec, history)},
      dispose() {home.body.remove(root)},
    };
    return spec;
  }
  function take(id, p, mods) {                                                  // copy one part into another project
    const rec = structuredClone(list().find(r => r.id==id)); if (!rec) return null;
    rec.mods = {...blank(), ...rec.mods};
    const n = Math.max(0, ...rec.mods.add.map(a => a.id), ...rec.mods.take.map(t => t.id))+1;
    if (p.added) {rec.mods.add.push({...structuredClone(p.added), id:n}); rec.mods.p['a'+n] = [...mods.rec]}
    else rec.mods.take.push({id:n, ...p.src});
    if (mods.mat) rec.mods.mat[(p.added ? 'a' : 'x')+n] = mods.mat;
    store.put(rec); return rec;
  }
  let folder = null;
  async function exportTo(spec) {                                               // the project as files in a folder you pick, such as Zygon Forge's
    const file = spec.name.replace(/[^\w\- ]+/g,'_'), files = [[file+'.stl', new STLExporter().parse(spec.object, {binary:true})], [file+'.json', JSON.stringify(spec.project, null, 1)]];
    if (window.showDirectoryPicker) {
      folder ||= await window.showDirectoryPicker({mode:'readwrite'});
      for (const [name,data] of files) {const w = await (await folder.getFileHandle(name, {create:true})).createWritable(); await w.write(data); await w.close()}
      return `saved in the folder "${folder.name}"`;
    }
    for (const [name,data] of files) {const a = Object.assign(document.createElement('a'), {href:URL.createObjectURL(new Blob([data])), download:name}); a.click()}
    return 'downloaded';
  }
  return {list, create, current, open, take, remove:store.remove, exportTo};
}
