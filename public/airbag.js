// Seat-belt airbag, real size, worked out from physics. A representative design, not AmSafe's drawings.
// Published: the module holds electronics, crash sensors and a lithium battery; the inflator stores helium at 6250 psi;
// it fires somewhere in 6-9 g. Everything marked "assumed" is a design choice made here.
export const D = {
  p0: 6250*6894.76,   // Pa, stored pressure
  Vc: 180e-6,         // m3, cylinder volume (assumed)
  d: 5e-3,            // m, orifice diameter (assumed)
  Vb: 30e-3,          // m3, bag volume (assumed)
  dv: 20e-3,          // m, two vent holes (assumed)
  Cd: .8,             // discharge coefficient (assumed)
  T0: 293,            // K
  r: 19e-3,           // m, cylinder inner radius (assumed)
  yield: 435e6,       // Pa, 4130 steel
  safety: 2,
  peak: 16, rise: .09,// crash pulse of 14 CFR 25.562: 16 g peak, reached in 0.09 s
  fire: 7,            // g, sensor threshold
  delay: .002,        // s, electronics and initiator (assumed)
  head: 4.5,          // kg (assumed)
  dv_head: 13.4,      // m/s, 44 ft/s
  soft: .2, hard: .03 // m, stopping distance into the bag / into a seat back (assumed)
};
const R = 2077, k = 5/3, cv = R/(k-1), cp = cv+R, atm = 101325, g0 = 9.81;       // helium, ideal gas

// mass flow through a hole, from pressure p, temperature T into pressure back
function flow(A, p, T, back) {
  if (p<=back) return 0;
  const x = Math.max(back/p, (2/(k+1))**(k/(k-1)));                               // below this ratio the hole is choked
  return D.Cd*A*p*Math.sqrt(2*k/((k-1)*R*T)*(x**(2/k)-x**((k+1)/k)));
}

export function simulate(end = .12, dt = 2e-6) {
  const A = Math.PI*D.d**2/4, Av = 2*Math.PI*D.dv**2/4, m0 = D.p0*D.Vc/(R*D.T0), U0 = m0*cv*D.T0;
  let mt = m0, Ut = U0, mb = 0, Eb = 0, V = 0, out = 0, full = false, tFull = 0, peak = atm;
  const fired = D.fire/D.peak*D.rise, start = fired+D.delay, rows = [];
  for (let i=0, t=0; t<=end; i++, t=i*dt) {
    const Tt = Ut/(mt*cv), pt = mt*R*Tt/D.Vc;
    // while filling, Eb is the bag's enthalpy at room pressure; once full, its internal energy at fixed volume
    const Tb = mb>0 ? Eb/(mb*(full?cv:cp)) : D.T0, pb = full ? mb*R*Tb/D.Vb : atm;
    if (!full) V = mb*R*Tb/atm;
    if (!full && V>=D.Vb) {full = true; tFull = t; Eb = mb*cv*Tb; V = D.Vb}
    peak = Math.max(peak, pb);
    if (i%250==0) rows.push({t, pt, Tt, pb, Tb, V, mt, Ut, Ub: mb*cv*Tb, W: atm*V, out});
    if (t<start) continue;
    const dm = Math.min(flow(A,pt,Tt,pb)*dt, mt*.5), leave = full ? Math.min(flow(Av,pb,Tb,atm)*dt, mb*.5) : 0;
    mt -= dm; Ut -= cp*Tt*dm; mb += dm-leave; Eb += cp*Tt*dm-cp*Tb*leave; out += cp*Tb*leave;
  }
  const wall = D.p0*D.r*D.safety/D.yield, a = d => D.dv_head**2/(2*d)/g0;
  return {rows, m0, U0, fired, tFull, peak, wall, energy: D.head*D.dv_head**2/2, soft: a(D.soft), hard: a(D.hard)};
}

// ---- the hardware. Metres, x along the seat, y up, z across the lap. Every group marked "joint" comes off.
export function build(T) {
  const root = new T.Group(), nodes = {};
  const mat = (color, more) => new T.MeshBasicMaterial({color, ...more});
  const add = (into, geo, color, x=0, y=0, z=0, more) => {const m = new T.Mesh(geo, mat(color,more)); m.position.set(x,y,z); into.add(m); return m};
  const boxG = (a,b,c) => new T.BoxGeometry(a,b,c), cyl = (r,h,n=32) => new T.CylinderGeometry(r,r,h,n);
  const part = (name, into=root, x=0, y=0, z=0) => {const g = nodes[name] = new T.Group(); g.name = name+'_link'; g.userData.joint = true; g.position.set(x,y,z); into.add(g); return g};
  const tube = (into, pts, r, color) => add(into, new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p))), 40, r, 8), color);

  for (const s of [-1,1]) add(part(s<0?'left_strap':'right_strap'), boxG(.048,.004,.19), 0x20252d, 0, 0, s*.125);
  const buckle = part('buckle'); add(buckle, boxG(.065,.018,.06), 0xb9bec6); add(buckle, boxG(.04,.006,.035), 0x8a1f1f, 0, .012, 0);
  const bag = part('airbag', root, 0, .016, -.12);
  add(bag, boxG(.075,.022,.15), 0x39414d);                                        // folded inside its cover on the strap
  const gas = add(bag, new T.SphereGeometry(1,48,32), 0xe9e4d6, 0, 0, 0, {transparent:true, opacity:.55}); gas.visible = false;
  // the rest sits under the seat's edge, on the aisle side, with the seat skirt taken away so you can reach it
  tube(part('gas_hose'), [[0,.016,-.2],[-.03,.035,-.23],[-.07,.012,0],[-.08,-.12,.2],[-.07,-.425,.24],[-.05,-.425,.24]], .007, 0x15171a);

  const inf = part('inflator', root, .05, -.425, .24), wall = D.p0*D.r*D.safety/D.yield; inf.rotation.y = Math.PI/2;
  const long = D.Vc/(Math.PI*D.r**2);
  add(inf, cyl(D.r+wall, long).rotateX(Math.PI/2), 0xc9a227);                      // wall thickness from hoop stress
  add(inf, cyl(.012,.025).rotateX(Math.PI/2), 0x9a9fa6, 0, 0, -long/2-.012);       // valve and burst disc outlet
  add(part('initiator', inf, 0, 0, long/2+.012), cyl(.009,.024).rotateX(Math.PI/2), 0xb4522d);

  const ema = part('module_case', root, -.2, -.43, .24);
  add(ema, boxG(.11,.006,.075), 0x2c6e8f, 0, -.017, 0);
  for (const s of [-1,1]) add(ema, boxG(.11,.03,.004), 0x2c6e8f, 0, -.002, s*.0355), add(ema, boxG(.004,.03,.067), 0x2c6e8f, s*.053, -.002, 0);
  add(part('module_cover', ema, 0, .016, 0), boxG(.11,.004,.075), 0x3d86aa);
  const pcb = part('circuit_board', ema, 0, -.01, 0); add(pcb, boxG(.098,.002,.063), 0x14663a);
  add(pcb, boxG(.016,.004,.016), 0x101010, -.012, .003, .008);                     // microcontroller
  add(pcb, cyl(.005,.012), 0x23408e, .006, .007, .018); add(pcb, cyl(.005,.012), 0x23408e, .019, .007, .018);   // firing capacitors
  for (let i=0; i<6; i++) add(pcb, boxG(.004,.0018,.0022), 0xd9c38a, -.04+i*.007, .002, .022);
  tube(pcb, [[-.012,.002,0],[.01,.002,-.012],[.035,.002,-.012],[.046,.002,-.025]], .0008, 0xd8a24a);            // copper track
  const sensor = part('crash_sensor', pcb, -.03, .006, -.012);                     // a mass on a spring: it moves by m a / k
  add(sensor, boxG(.022,.008,.014), 0x8a8f98, 0, 0, 0, {transparent:true, opacity:.4});
  add(sensor, boxG(.007,.005,.008), 0xffd166, .002, 0, 0); tube(sensor, [...Array(25)].map((_,i) => [-.01+i*.00036, Math.sin(i*1.6)*.002, Math.cos(i*1.6)*.002]), .0005, 0xeeeeee);
  add(part('battery', ema, .022, -.004, -.02), cyl(.0085,.05).rotateZ(Math.PI/2), 0xd7d7d7);
  const wires = part('firing_leads');
  for (const [dz,color] of [[0,0xd33a2c],[.008,0x111111]]) tube(wires, [[-.16,-.43,.25+dz],[-.12,-.446,.28+dz],[.1,-.446,.28+dz],[.05+long/2+.024,-.425,.24+dz]], .0016, color);

  // the bag's shape for a given gas volume: an ellipsoid of that volume, growing up and away from the lap
  const full = [.17,.22,.2], unit = Math.cbrt(D.Vb/(4/3*Math.PI*full[0]*full[1]*full[2]));
  const inflate = V => {
    const s = Math.cbrt(Math.max(0,V)/D.Vb)*unit;
    gas.visible = V>1e-5; gas.scale.set(full[0]*s, full[1]*s, full[2]*s); gas.position.set(-full[0]*s*.6, full[1]*s, 0);
  };
  return {root, nodes, inflate, gas};
}
