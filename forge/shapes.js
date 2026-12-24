// Zygon Forge part shapes (mm, Z up), used by the Forge and by the bench in the guild world
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
const TYPES = {
  gear:  { label:'Gear',  def:{ m:2, z:20, pa:20, thick:8, bore:8 },
           fields:[['m','Module',0.2,0.5],['z','Teeth',6,1],['pa','Pressure °',10,0.5],['thick','Thickness',0.5,1],['bore','Bore Ø',0,1]] },
  disc:  { label:'Disc',  def:{ dia:30, thick:20, bore:0 },
           fields:[['dia','Diameter',1,1],['thick','Length',0.5,1],['bore','Bore Ø',0,1]] },
  plate: { label:'Plate', def:{ w:60, h:40, thick:5, bore:6 },
           fields:[['w','Width',1,1],['h','Height',1,1],['thick','Thickness',0.5,1],['bore','Hole Ø',0,1]] },
  sketch:{ label:'Sketch',def:{ depth:10 },
           fields:[['depth','Extrude',0.5,1]] },
  motor: { label:'Motor', def:{ dia:36, volt:12, rpm:65, vin:12, stall:0, sweep:0 },     // electrical device: parallel-shaft DC gearmotor (photo label values)
           fields:[['dia','Body Ø',10,1],['volt','Rated V',0,0.5],['rpm','Rated RPM',0,1],['vin','Supply V',0,0.5],['stall','Stall torque N·m',0,0.01],['sweep','Sweep ± ° (0=free)',0,5]] },
  ttmotor:{ label:'TT Motor', def:{ scale:1, volt:0, rpm:0, vin:0, stall:0, sweep:0 },   // yellow plastic gearmotor, no label: ratings unknown until measured
           fields:[['scale','Scale ×',0.2,0.05],['volt','Rated V',0,0.5],['rpm','RPM',0,1],['vin','Supply V',0,0.5],['stall','Stall torque N·m',0,0.01],['sweep','Sweep ± ° (0=free)',0,5]] },
  uno:   { label:'Arduino UNO', def:{ scale:1, volt:5 },   fields:[['scale','Scale ×',0.2,0.05],['volt','Logic V',0,0.1]] },
  esp32: { label:'ESP32',       def:{ scale:1, volt:3.3 }, fields:[['scale','Scale ×',0.2,0.05],['volt','Logic V',0,0.1]] },
  iron:  { label:'Soldering iron', def:{ scale:1, volt:230, watt:0 },   // mains tool; wattage not readable on the photo
           fields:[['scale','Scale ×',0.2,0.05],['volt','Mains V',0,10],['watt','Power W',0,5]] },
  pen3d: { label:'3D Pen',      def:{ scale:1, volt:5 },   fields:[['scale','Scale ×',0.2,0.05],['volt','Input V',0,0.1]] },
  mesh:  { label:'Part', def:{ scale:1 }, fields:[['scale','Scale ×',0.05,0.05]] },      // a part taken off an object in the guild world
  shape: { label:'Sheet', def:{ thick:1 },          // imported flat profile (outer + holes) extruded, placed by a 3D basis
           fields:[['thick','Thickness',0.1,0.5]] },
};
/* ---------- geometry ---------- */
const inv = a => Math.tan(a) - a;

function gearOutline(m, z, paDeg) {
  const a = paDeg * Math.PI/180, rp = m*z/2, rb = rp*Math.cos(a);
  const ra = rp + m, rf = Math.max(rp - 1.25*m, 0.1*m);
  const r0 = Math.max(rb, rf);
  const thb = Math.PI/(2*z) + inv(a);                 // half tooth angle at base circle
  const phi = r => thb - inv(Math.acos(Math.min(1, rb/r)));   // involute flank angle at radius r
  const N = 10, pts = [], P = (r,t) => pts.push(new THREE.Vector2(r*Math.cos(t), r*Math.sin(t)));
  for (let i = 0; i < z; i++) {
    const c = 2*Math.PI*i/z;
    if (rf < rb) P(rf, c - phi(r0));
    for (let k = 0; k <= N; k++) { const r = r0 + (ra-r0)*k/N; P(r, c - phi(r)); }
    for (let k = N; k >= 0; k--) { const r = r0 + (ra-r0)*k/N; P(r, c + phi(r)); }
    if (rf < rb) P(rf, c + phi(r0));
    const s = c + phi(r0), e = c + 2*Math.PI/z - phi(r0);       // root arc to next tooth
    for (let k = 1; k <= 3; k++) P(rf, s + (e-s)*k/4);
  }
  return pts;
}

function addBore(shape, bore, maxD) {
  if (bore > 0 && bore < maxD) {
    const h = new THREE.Path(); h.absarc(0, 0, bore/2, 0, Math.PI*2, true); shape.holes.push(h);
  }
}

/* DC gearmotor, motor axis = local +Z, proportions (x Body Ø) measured from the label photo:
   white cap 0 .. .86, silver can .86 .. 1.45, oval gear case 1.45 .. 1.74, output shaft 1.74 .. 2.17 offset .62 sideways (+X). */
function motorGeometry(D) {
  const cyl = (r, z0, z1) => { const g = new THREE.CylinderGeometry(r, r, z1 - z0, 40).rotateX(Math.PI/2); g.translate(0, 0, (z0+z1)/2); return g; };
  const hull = pts => {                                             // monotone-chain convex hull
    pts = pts.slice().sort((a,b) => a[0]-b[0] || a[1]-b[1]); const cr = (o,a,b) => (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0]);
    const lo = [], up = [];
    for (const p of pts) { while (lo.length > 1 && cr(lo.at(-2), lo.at(-1), p) <= 0) lo.pop(); lo.push(p); }
    for (const p of pts.slice().reverse()) { while (up.length > 1 && cr(up.at(-2), up.at(-1), p) <= 0) up.pop(); up.push(p); }
    return lo.slice(0,-1).concat(up.slice(0,-1));
  };
  const ring = (cx, r) => Array.from({length:36}, (_, i) => [cx + r*Math.cos(i/36*2*Math.PI), r*Math.sin(i/36*2*Math.PI)]);
  const off = .62*D;
  const caseShape = new THREE.Shape(hull([...ring(0, .55*D), ...ring(off, .40*D)]).map(q => new THREE.Vector2(q[0], q[1])));
  const gcase = new THREE.ExtrudeGeometry(caseShape, { depth:.29*D, bevelEnabled:false }); gcase.translate(0, 0, 1.45*D);
  const wire = (y) => { const g = new THREE.CylinderGeometry(.025*D, .025*D, .6*D, 8).rotateZ(Math.PI/2); g.translate(-.47*D - .3*D, y, .84*D); return g; };
  const bush = cyl(.14*D, 1.74*D, 1.80*D); bush.translate(off, 0, 0);
  const shaft = cyl(.055*D, 1.74*D, 2.17*D); shaft.translate(off, 0, 0);
  const geos = [gcase, cyl(.5*D, .86*D, 1.45*D), cyl(.47*D, 0, .86*D), shaft, wire(.04*D), wire(-.04*D), bush].map(g => g.toNonIndexed());
  geos.forEach(g => { g.deleteAttribute('uv'); });
  return mergeGeometries(geos, true);                                // groups -> material index per piece
}
/* Yellow TT gearmotor (photos 12-15). Local axes: long axis = +Z (motor end at +Z), output shaft through the body along X.
   mm, assuming the standard TT size; proportions checked on the photos (shaft end 5.4 mm = 60 px vs body 245 px -> 19.5 mm). */
function ttGeometry(s) {
  const ell = (rx, ry, z0, z1) => { const g = new THREE.CylinderGeometry(1, 1, z1 - z0, 32).rotateX(Math.PI/2).scale(rx, ry, 1); g.translate(0, 0, (z0+z1)/2); return g; };
  const body = new THREE.BoxGeometry(22.5, 19.5, 38).translate(0, 0, 19);
  const neck = ell(11, 8.8, 38, 49), can = ell(10.5, 8, 49, 58), cap = ell(10.5, 8, 58, 66);
  const bush = ell(3.5, 3.5, 66, 68);
  const shaft = new THREE.CylinderGeometry(2.7, 2.7, 39, 20).rotateZ(Math.PI/2).translate(0, 0, 7);
  const geos = [body, neck, can, cap, shaft, bush].map(g => { g = g.toNonIndexed(); g.deleteAttribute('uv'); return g; });
  const g = mergeGeometries(geos, true); g.scale(s, s, s); return g;
}
/* ---- boards and the 3D pen: built from coloured boxes/cylinders (vertex colours, one material). mm, local origin = PCB underside corner.
   Sizes: UNO uses the standard 68.6 x 53.3 mm outline and mounting holes; every other position was read off the photos (x = px/14.5, y = px/12.8). ---- */
const BOARD_MAT = new THREE.MeshStandardMaterial({ vertexColors:true, metalness:.15, roughness:.55 });
function paint(g, hex) {
  g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv');
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n*3);
  for (let i = 0; i < n; i++) { a[3*i] = c.r; a[3*i+1] = c.g; a[3*i+2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
const bx  = (w, d, h, x, y, z, hex) => paint(new THREE.BoxGeometry(w, d, h).translate(x, y, z + h/2), hex);          // x,y centre, z = base
const cyl2 = (rA, rB, h, x, y, z, hex) => paint(new THREE.CylinderGeometry(rB, rA, h, 28).rotateX(Math.PI/2).translate(x, y, z + h/2), hex);   // rA at z, rB at z+h
const hdr = (n, x0, y, hex, z, h) => bx(2.54*n, 2.54, h, x0 + 1.27*(n-1), y, z, hex);
function plate(w, h, t, holes, hex) {
  const sh = new THREE.Shape(); sh.moveTo(0,0); sh.lineTo(w,0); sh.lineTo(w,h); sh.lineTo(0,h); sh.closePath();
  holes.forEach(([x, y, d]) => { const p = new THREE.Path(); p.absarc(x, y, d/2, 0, Math.PI*2, true); sh.holes.push(p); });
  return paint(new THREE.ExtrudeGeometry(sh, { depth:t, bevelEnabled:false, curveSegments:16 }), hex);
}
const done = (list, s) => { const g = mergeGeometries(list, false); g.scale(s, s, s); return g; };

function unoGeometry(s) {     // photos 16-19: ATmega328P-PU DIP, 16 MHz crystal, USB-B, DC jack, 2x 47uF caps, reset button
  const T = 1.6, H = 0x16181a, G = 0xd4af37, S = 0xc4cad0;
  const g = [plate(68.6, 53.3, T, [[54.6,50.8,3.2],[53.3,2.6,3.2],[2.5,45.7,3.2],[2.5,17.8,3.2]], 0x0b6e9c)];
  g.push(hdr(8, 2.6, 2.5, H, T, 8.5), hdr(10, 24.8, 2.5, H, T, 8.5), hdr(6, 4.6, 50.8, H, T, 8.5), hdr(8, 21.0, 50.8, H, T, 8.5));
  g.push(bx(34.8, 7.6, 4.5, 20.3, 38.7, T, 0x15171a));                      // ATmega328P-PU
  g.push(bx(11, 4.6, 3.5, 42.8, 28.1, T, S));                               // crystal "16.000"
  g.push(bx(17.5, 12, 10.9, 62.5, 17.6, T, S));                             // USB-B
  g.push(bx(14, 9.5, 11, 57.5, 46.5, T, 0x17191b));                         // DC jack
  g.push(cyl2(3.15, 3.15, 6, 37.6, 44.1, T, S), cyl2(3.15, 3.15, 6, 44.5, 44.1, T, S));      // 47uF 35V caps
  g.push(bx(6, 6, 3.5, 58.5, 5.0, T, 0xcfd3d6), cyl2(1.4, 1.4, 1.2, 58.5, 5.0, T + 3.5, 0xd33a3a));   // reset button
  g.push(bx(5.08, 7.62, 2.5, 2.8, 26.4, T, H), bx(7.62, 5.08, 2.5, 46.9, 7.0, T, H));         // ICSP headers
  for (const dy of [-2.54, 0, 2.54]) for (const dx of [-1.27, 1.27]) g.push(bx(.64, .64, 6, 2.8 + dx, 26.4 + dy, T + 2.5, G));
  for (const dx of [-2.54, 0, 2.54]) for (const dy of [-1.27, 1.27]) g.push(bx(.64, .64, 6, 46.9 + dx, 7.0 + dy, T + 2.5, G));
  g.push(bx(6.5, 7, 1.8, 53.8, 36.3, T, 0x222428), bx(5, 5, 0.9, 44.7, 20.2, T, 0x222428));  // regulator, USB chip
  return done(g, s);
}

function espGeometry(s) {     // photos 20-22: DOIT-style DevKit V1, 30 pins, ESP32-WROOM-32, CP2102, micro-USB; header pins are on the underside
  const T = 1.6, H = 0x15171a, S = 0xc8cdd2;
  const g = [plate(52.7, 27, T, [[2.3,24.7,3.2],[50.4,24.7,3.2],[2.3,2.3,3.2],[50.4,2.3,3.2]], 0x14161a)];
  for (const [y, x0] of [[25.0, 6.0], [2.0, 5.7]]) {
    g.push(bx(2.54*15, 2.54, 2.5, x0 + 1.27*14, y, -2.5, H));
    for (let i = 0; i < 15; i++) g.push(bx(.64, .64, 11, x0 + 2.54*i, y, -13.5, 0xb8894a));
  }
  g.push(bx(25.5, 18, 0.8, 13.25, 13.5, T, 0x0e0e10), bx(19.1, 17.4, 2.4, 15.2, 13.5, T + 0.8, S));   // WROOM-32 module + shield can
  g.push(bx(5.6, 8, 2.7, 49.4, 14.0, T, S));                                                           // micro-USB
  g.push(bx(5, 5, 0.9, 37.6, 19.5, T, 0x1a1a1a), bx(6.5, 7, 1.7, 37.2, 10.0, T, 0x1a1a1a), bx(6, 3.2, 2.6, 33.3, 6.8, T, 0xd9a441));
  for (const [x, y] of [[45.6, 21.5], [47.5, 6.0]]) g.push(bx(6, 6, 3.5, x, y, T, 0x222428), cyl2(1.5, 1.5, 1, x, y, T + 3.5, 0xdddddd));   // BOOT, EN
  return done(g, s);
}

function penGeometry(s) {     // photos 23-26: pink 3D pen, long axis = +Z, tip at z=0, top (display side) = +Y. Silhouette-level model.
  const P = 0xd8a9e6, W = 0xf3f0f5, D = 0x222226;
  const g = [cyl2(0.9, 1.3, 6, 0, 0, -4, P),                       // filament stub at the tip
    cyl2(5.5, 10, 32, 0, 0, 0, D),                                 // dark nozzle cover
    cyl2(11, 14.5, 88, 0, 0, 32, P),                               // front body
    cyl2(14.5, 17, 60, 0, 0, 120, P),                              // rear body
    cyl2(17, 17.5, 10, 0, 0, 180, W),                              // white end cap
    bx(14, 2, 8, 0, 14.5, 98, 0x101114),                           // OLED
    bx(4, 1.6, 4, -5.5, 15.4, 111, W), bx(4, 1.6, 4, 5.5, 15.4, 111, W),   // + / - buttons
    bx(8, 1.6, 22, 0, 13.4, 58, W)];                               // feed slider
  return done(g, s);
}

function ironGeometry(s) {    // photo 29: yellow-handle mains soldering iron, tip at z=0, handle toward +Z. Proportions read from the photo (handle 38 %, collar 8 %, barrel 37 %, tip 17 % of the iron), absolute size assumed ~300 mm with cord stub
  const g = [cyl2(3, 3, 44, 0, 0, 0, 0xb87333),          // copper tip
    cyl2(4.5, 4.5, 22, 0, 0, 44, 0x6b5a4a),              // tip nut / oxidised section
    cyl2(4, 4, 84, 0, 0, 66, 0xc0c4c8),                  // steel barrel (heater inside)
    cyl2(4, 11, 22, 0, 0, 150, 0x111111),                // black guard / collar
    cyl2(10.5, 12.5, 100, 0, 0, 172, 0xf2c200),          // yellow handle
    cyl2(5, 3.5, 25, 0, 0, 272, 0x111111),               // strain relief
    cyl2(2.5, 2.5, 40, 0, 0, 297, 0xf2c200)];            // start of the cable
  return done(g, s);
}
const LAY = [1,0,0, 0,0,-1, 0,1,0];                            // basis that lays the motor on its side (axis along +Y)

function buildGeometry(part) {
  if (part.type === 'motor') return motorGeometry(part.p.dia);
  if (part.type === 'ttmotor') return ttGeometry(part.p.scale);
  if (part.type === 'uno') return unoGeometry(part.p.scale);
  if (part.type === 'esp32') return espGeometry(part.p.scale);
  if (part.type === 'pen3d') return penGeometry(part.p.scale);
  if (part.type === 'iron') return ironGeometry(part.p.scale);
  if (part.type === 'mesh') {                                     // the triangles stay with the game; the scene only says which part
    const from = (globalThis.forgeMeshes || parent.forgeMeshes).get(part.shape.ref.join()).attributes.position.array;   // copied: it may come from the game's page
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(from), 3)).scale(part.p.scale, part.p.scale, part.p.scale);
    g.computeVertexNormals(); return g;
  }
  const p = part.p; let shape = new THREE.Shape(), depth = p.thick;
  if (part.type === 'gear') {
    shape.setFromPoints(gearOutline(p.m, Math.round(p.z), p.pa));
    addBore(shape, p.bore, p.m*(p.z-2.5)-1);
  } else if (part.type === 'disc') {
    shape.absarc(0, 0, p.dia/2, 0, Math.PI*2, false); addBore(shape, p.bore, p.dia-0.5);
  } else if (part.type === 'plate') {
    const w = p.w/2, h = p.h/2;
    shape.moveTo(-w,-h); shape.lineTo(w,-h); shape.lineTo(w,h); shape.lineTo(-w,h); shape.closePath();
    addBore(shape, p.bore, Math.min(p.w, p.h)-0.5);
  } else if (part.type === 'shape') {
    const V = a => new THREE.Vector2(a[0], a[1]);
    shape.setFromPoints(part.shape.outer.map(V)); depth = p.thick;
    part.shape.holes.forEach(h => shape.holes.push(new THREE.Path(h.map(V))));
  } else {
    shape.setFromPoints(part.pts.map(q => new THREE.Vector2(q[0], q[1]))); depth = p.depth;
  }
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled:false, curveSegments:48 });
}

const AX = { x:new THREE.Vector3(1,0,0), y:new THREE.Vector3(0,1,0), z:new THREE.Vector3(0,0,1) };
function bodyQuat(part) {
  const q = new THREE.Quaternion();
  if (part.basis) { const b = part.basis, V = i => new THREE.Vector3(b[i], b[i+1], b[i+2]);
    q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0), V(3), V(6))); }       // local x,y,z -> world axes
  const d = Math.PI/180, r = (ax, a) => new THREE.Quaternion().setFromAxisAngle(ax, (a || 0) * d);
  return r(AX.y, part.p.pitch).multiply(r(AX.x, part.p.roll)).multiply(r(AX.z, part.p.rot)).multiply(q);
}
const totalQuat = part => (part.q ? new THREE.Quaternion().fromArray(part.q) : new THREE.Quaternion()).multiply(bodyQuat(part));
export { TYPES, buildGeometry, motorGeometry, bodyQuat, totalQuat, AX, LAY };
