// Runs a CAD model: physics gives the speed, the geometry in rigs.json gives where every moving part is.
// Sizes (stroke, bore, rod, teeth, rotor) are measured from the model. Pressures, inertia and masses are assumed, and say so.
import * as T from 'three';

const TAU = Math.PI*2, clamp = (v,a,b) => Math.min(b,Math.max(a,v)), f = (v,d=0) => v.toLocaleString('en',{maximumFractionDigits:d, minimumFractionDigits:d});
const Z = new T.Vector3(0,0,1);
const move = (x,y,z=0) => new T.Matrix4().makeTranslation(x,y,z);
function about(c, axis, angle) {return move(...c).multiply(new T.Matrix4().makeRotationAxis(axis,angle)).multiply(move(-c[0],-c[1],-c[2]||0))}
const turn = ([x,y], a) => [x*Math.cos(a)-y*Math.sin(a), x*Math.sin(a)+y*Math.cos(a)];
const carry = (p0, p, a) => move(p[0],p[1]).multiply(new T.Matrix4().makeRotationZ(a)).multiply(move(-p0[0],-p0[1]));   // point p0 goes to p, turned by a

// brake mean effective pressure (bar), rpm of best filling, idle and red line: typical for the type, not in the CAD file
const ENGINES = {radial:[11,1800,600,2700], boxer:[11,4500,800,6500], '2jz':[17,4200,750,7000], v8:[19,4000,650,7000], f1:[30,10500,4000,12000], w16:[22,4000,700,6700], wankel:[11,6000,900,9000]};

// ---- where the crank and every cylinder are at crank angle q (radians, about z)
export function linkage(rig, q) {
  const C0 = rig.pin, C = C0 && turn(C0,q);
  const cylinder = (c, P) => {
    const n = Math.hypot(...c.Q), u = [c.Q[0]/n, c.Q[1]/n], L = Math.hypot(c.Q[0]-c.P[0], c.Q[1]-c.P[1]);
    const s = P[0]*u[0]+P[1]*u[1] + Math.sqrt(L*L-(P[0]*u[1]-P[1]*u[0])**2), Q = [u[0]*s, u[1]*s];
    const a = Math.atan2(Q[1]-P[1],Q[0]-P[0]) - Math.atan2(c.Q[1]-c.P[1],c.Q[0]-c.P[0]);
    return {P, Q, a, s, L, moved:[Q[0]-c.Q[0], Q[1]-c.Q[1]]};
  };
  let beta = 0;
  return rig.cyl.map((c,i) => {
    let P = turn(c.P,q);                                               // a crankpin of its own
    if (c.link) {const r = turn([c.P[0]-C0[0], c.P[1]-C0[1]], beta); P = [C[0]+r[0], C[1]+r[1]]}       // on the master rod's hub
    const at = cylinder(c,P); if (C0 && !i) beta = at.a;
    return at;
  });
}

// the crank angle of each cylinder's firing top dead centre: evenly spread over the two turns of a four-stroke
function firing(rig) {
  const tdc = rig.cyl.map((c,i) => {let best = 0, far = -1e9; for (let d=0; d<360; d++) {const s = linkage(rig, -d*Math.PI/180)[i].s; if (s>far) far = s, best = d} return best});
  const order = tdc.map((d,i) => i).sort((a,b) => tdc[a]-tdc[b] || a-b), out = [];
  order.forEach((i,n) => out[i] = (tdc[i]+360*(n%2))*Math.PI/180);
  return out;
}
const STROKES = [['power',[1,.42,.12]], ['exhaust',[.55,.55,.6]], ['intake',[.25,.6,1]], ['compression',[1,.85,.3]]];

export function machine(id, rig) {
  const s = {on:false, xray:true, w:0, u:0, angle:rig.motions.map(() => 0), shift:[0,0,0], torque:0}, base = {};
  const moving = new Set(rig.motions.flatMap(m => m.p));
  const slider = (key, label, min, max, step, value, unit, digits=0) => (s[key] ??= value, {key, label, min, max, step, unit, digits});
  const slow = () => slider('slowness', 'slow motion 1 :', 1, 400, 1, 60, '×');
  let controls, step, read, formulas, rotate = m => m.k, note = '';

  if (rig.kind=='engine' && rig.shell) {
    note = 'This CAD file has no crankshaft or pistons inside: only the belts, pulleys and flywheel can turn.';
    controls = [slider('rpm','crank speed',0,6500,50,900,'rpm'), slow()];
    step = dt => {s.w += (s.on ? s.rpm*TAU/60-s.w : -s.w)*Math.min(1,dt*2)};
    read = () => `crank ${f(s.w*60/TAU)} rpm\nbelt speed ${f(s.w*.049,1)} m/s`;
    formulas = () => [`v_{belt}=\\omega r=${f(s.w,0)}\\times0.049=${f(s.w*.049,1)}\\,\\mathrm{m/s}`, `\\frac{\\omega_2}{\\omega_1}=\\frac{d_1}{d_2}=\\frac{98}{122}=0.80`];
  } else if (rig.kind=='engine' || rig.kind=='wankel') {
    const rotary = rig.kind=='wankel', [bmep, best, idle, red] = ENGINES[id];
    const r = rotary ? rig.e/1000 : Math.hypot(...(rig.pin||rig.cyl[0].P))/1000, b = rotary ? 0 : rig.bore/1000, n = rotary ? 2 : rig.cyl.length;
    const chamber = rotary ? 3*Math.sqrt(3)*rig.e*rig.R*rig.w/1e9 : Math.PI/4*b*b*2*r, Vd = n*chamber, per = rotary ? TAU : 2*TAU;   // work of Vd every "per" radians
    const I = .08+25*Vd, Tmax = bmep*1e5*Vd/per, L = rotary ? 0 : Math.hypot(rig.cyl[n-1].Q[0]-rig.cyl[n-1].P[0], rig.cyl[n-1].Q[1]-rig.cyl[n-1].P[1])/1000;
    const load = Tmax*.9/(red*TAU/60)**2;                             // a water brake: torque grows with speed squared
    const fire = rotary ? null : firing(rig), stroke = i => STROKES[Math.floor((((s.u-fire[i])%(2*TAU))+2*TAU)%(2*TAU)/Math.PI)%4];
    controls = [slider('throttle','throttle',0,100,1,25,'%'), slider('load','brake load',0,100,1,20,'%'), slow()];
    s.pull = s.drag = s.brake = 0;
    step = dt => {
      const N = s.w*60/TAU;
      let t = s.on ? s.throttle/100 : 0;
      if (s.on && N<idle) t = Math.max(t, clamp(.25+(idle-N)/idle, 0, 1));          // idle control
      if (N>red) t = 0;                                                            // rev limiter
      s.pull = t*Tmax*Math.max(.2, 1-.45*((N-best)/best)**2);
      s.drag = s.w>0 ? (.6+.00018*N)*1e5*Vd/per : 0;                               // friction and pumping
      s.brake = s.on ? load*s.load/100*s.w*s.w : 0;
      const starter = s.on && N<idle*.6 ? Tmax*.5 : 0;
      s.w = Math.max(0, s.w+(s.pull+starter-s.drag-s.brake-(s.on ? 0 : s.w*I*.5))/I*dt);
      s.torque = s.pull-s.drag;
    };
    read = () => `${f(s.w*60/TAU)} rpm   ${s.on ? '' : '(off)'}\ntorque ${f(s.torque)} N·m   power ${f(s.torque*s.w/1000,1)} kW\n`+
      (rotary ? `rotors turn at ${f(s.w*20/TAU)} rpm, a third of the shaft\n` : `piston speed ${f(4*r*s.w/TAU,1)} m/s mean\ncylinder 1: ${s.w ? stroke(0)[0] : 'at rest'}\n`)+
      `shown ${f(s.w*60/TAU/s.slowness,1)} rpm`;
    formulas = () => [
      ...(rotary ? [`x=e\\cos3\\alpha+R\\cos\\alpha,\\; y=e\\sin3\\alpha+R\\sin\\alpha`, `V_h=3\\sqrt3\\,eRw=${f(chamber*1e6)}\\,\\mathrm{cm^3}`]
        : [`x=r\\cos\\theta+\\sqrt{l^2-r^2\\sin^2\\theta}`, `r=${f(r*1000)},\\; l=${f(L*1000)},\\; b=${f(b*1000)}\\,\\mathrm{mm}`, `V_d=n\\tfrac{\\pi}{4}b^2(2r)=${f(Vd*1000,2)}\\,\\mathrm{L}`,
           `a_{max}=r\\omega^2(1+\\tfrac{r}{l})=${f(r*s.w*s.w*(1+r/L)/9.81)}\\,g`]),
      `T=\\frac{p_{me}V_d}{${rotary ? '2' : '4'}\\pi},\\; p_{me}\\le${bmep}\\,\\mathrm{bar}`,
      `I\\dot\\omega=T_{gas}-T_f-T_{load}`, `${f(I,2)}\\,\\dot\\omega=${f(s.pull)}-${f(s.drag)}-${f(s.brake)}`, `P=T\\omega=${f(s.torque*s.w/1000,1)}\\,\\mathrm{kW}`];
    note = `Sizes are measured from the model. Cylinder pressure (${bmep} bar), inertia and brake are typical values, not from the file.`+(rotary ? '' : ' Piston colour: orange power, grey exhaust, blue intake, yellow compression.');
    if (!rotary) s.tint = i => {const m = rig.motions[i]; return s.on && m.t=='piston' ? stroke(m.i)[1] : null};
    else s.tint = i => rig.motions[i].t=='rotor' ? (i==1 ? [1,.5,.15] : [.3,.65,1]) : null;           // the two rotors, told apart
  } else if (rig.kind=='gearbox') {
    const z = rig.teeth;
    controls = [slider('gear','gear (0 = neutral)',0,6,1,1,''), slider('rpm','input speed',0,6000,50,2000,'rpm'), slider('tin','input torque',0,400,5,150,'N·m'), slow()];
    const ratio = () => s.gear ? z[s.gear-1][1]/z[s.gear-1][0] : 0;
    step = dt => {
      s.w += (s.on ? s.rpm*TAU/60-s.w : -s.w)*Math.min(1,dt*2);
      for (let n=0; n<3; n++) {const to = s.gear==2*n+1 ? -8 : s.gear==2*n+2 ? 8 : 0; s.shift[n] += clamp(to-s.shift[n], -dt*30, dt*30)}
      const to = s.gear ? s.w/ratio() : 0; s.wout = s.gear ? to : Math.max(0, (s.wout||0)-dt*20);
    };
    rotate = m => m.t=='gear' ? m.k : m.t=='out' ? (s.gear && s.w ? -s.wout/s.w : 0) : 1;
    read = () => `${s.gear ? 'gear '+s.gear+' · ratio '+f(ratio(),2) : 'neutral'}\nin ${f(s.w*60/TAU)} rpm\nout ${f((s.wout||0)*60/TAU)} rpm\nout torque ${f(s.tin*ratio()*.96)} N·m`;
    formulas = () => [`i=\\frac{z_2}{z_1}=${s.gear ? `\\frac{${z[s.gear-1][1]}}{${z[s.gear-1][0]}}=${f(ratio(),2)}` : '0'}`, `\\omega_{out}=\\omega_{in}/i`, `T_{out}=\\eta\\,i\\,T_{in},\\;\\eta=0.96`, `a=\\tfrac{m}{2}(z_1+z_2)=\\tfrac{2.5}{2}\\times80=100\\,\\mathrm{mm}`];
    note = 'Teeth counts are read from the gear sizes. The gear you choose locks to the output shaft; the others spin free on it.';
  } else if (rig.kind=='turbofan') {
    const R = rig.d/2, A = Math.PI*R*R, n1 = 8500, n2 = 15000;
    controls = [slider('throttle','thrust lever',0,100,1,30,'%'), slow()];
    s.n2 = 0;
    step = dt => {s.n2 += ((s.on ? .6+.4*s.throttle/100 : 0)-s.n2)*Math.min(1,dt*.9); s.w1 = n1*s.n2**2.6*TAU/60; s.w = n2*s.n2*TAU/60};
    const ve = () => .42*(s.w1||0)*R;
    rotate = m => m.t=='lp' ? -(s.w ? s.w1/s.w : 0) : -1;
    read = () => `fan (N1) ${f((s.w1||0)*60/TAU)} rpm\ncore (N2) ${f(s.w*60/TAU)} rpm\nstatic thrust ${f(1.225*A*ve()**2/1000,2)} kN`;
    formulas = () => [`\\dot m=\\rho A v_e=1.225\\times${f(A,2)}\\times${f(ve())}=${f(1.225*A*ve())}\\,\\mathrm{kg/s}`, `F=\\dot m\\,v_e=${f(1.225*A*ve()**2/1000,2)}\\,\\mathrm{kN}`, `P_{jet}=\\tfrac12\\dot m v_e^2=${f(1.225*A*ve()**3/2000)}\\,\\mathrm{kW}`];
    note = 'Two separate shafts: the front fan with the last turbine stages, the core with its compressor and first turbine. Rings between the stages stand still.';
  } else if (rig.kind=='rotor') {
    const D = .304, CT = .11, kg = 3.2;
    controls = [slider('lift','lift motors',0,100,1,50,'%'), slider('cruise','pusher motor',0,100,1,0,'%'), slow()];
    s.n = s.np = 0;
    step = dt => {s.n += ((s.on ? 130*s.lift/100 : 0)-s.n)*Math.min(1,dt*4); s.np += ((s.on ? 150*s.cruise/100 : 0)-s.np)*Math.min(1,dt*4); s.w = Math.max(s.n,s.np)*TAU};
    const F = () => 4*CT*1.225*s.n**2*D**4;
    rotate = (m,i) => i<4 ? m.k*(s.w ? s.n*TAU/s.w : 0) : (s.w ? s.np*TAU/s.w : 0);
    read = () => `lift rotors ${f(s.n*60)} rpm\npusher ${f(s.np*60)} rpm\nlift ${f(F(),1)} N, weight ${f(kg*9.81,1)} N\n${F()>kg*9.81 ? 'it would climb' : F()>0 ? 'not enough to lift off' : 'at rest'}`;
    formulas = () => [`F=4\\,C_T\\rho n^2D^4=${f(F(),1)}\\,\\mathrm{N}`, `n=${f(s.n,1)}\\,\\mathrm{rev/s},\\;D=0.304\\,\\mathrm{m},\\;C_T=0.11`, `mg=${kg}\\times9.81=${f(kg*9.81,1)}\\,\\mathrm{N}`];
    note = 'Diagonal rotors turn the same way, so their torques cancel. Mass 3.2 kg is assumed.';
  } else if (rig.kind=='fan') {
    controls = [slider('rpm','fan speed',0,2000,20,900,'rpm'), slow()];
    step = dt => {s.w += ((s.on ? s.rpm*TAU/60 : 0)-s.w)*Math.min(1,dt*1.5)};
    const Q = () => 75*s.w*60/TAU/1500;
    read = () => `${f(s.w*60/TAU)} rpm\nairflow ${f(Q(),1)} CFM per fan\npower ${f(2.4*(s.w*60/TAU/1500)**3,2)} W per fan`;
    formulas = () => [`Q\\propto nD^3,\\; \\Delta p\\propto n^2D^2,\\; P\\propto n^3D^5`, `P=2.4\\left(\\tfrac{${f(s.w*60/TAU)}}{1500}\\right)^3=${f(2.4*(s.w*60/TAU/1500)**3,2)}\\,\\mathrm{W}`];
    note = 'Fan laws, scaled from a typical 120 mm fan (75 CFM, 2.4 W at 1500 rpm).';
  } else if (rig.kind=='conveyor') {
    controls = [slider('speed','belt speed',0,1,.01,.3,'m/s',2), slider('gap','carton spacing',.3,1.5,.05,.7,'m',2), slider('slowness','slow motion 1 :',1,20,1,1,'×')];
    step = dt => {s.w += ((s.on ? s.speed/rig.radius : 0)-s.w)*Math.min(1,dt*3)};
    read = () => `rollers ${f(s.w*60/TAU)} rpm\nbelt ${f(s.w*rig.radius,2)} m/s\n${f(s.w*rig.radius/s.gap*3600)} cartons an hour`;
    formulas = () => [`v=\\omega r=${f(s.w,1)}\\times${rig.radius}=${f(s.w*rig.radius,2)}\\,\\mathrm{m/s}`, `N=\\frac{3600\\,v}{d}=${f(s.w*rig.radius/s.gap*3600)}\\,/\\mathrm{h}`];
    note = 'Rollers and tape wheels turn; the file does not say how its arms move, so they stand still.';
  } else {                                                             // bearings
    controls = [slider('rpm','shaft speed',0,30000,100,3000,'rpm'), slider('slowness','slow motion 1 :',1,2000,1,200,'×')];
    step = dt => {s.w += ((s.on ? s.rpm*TAU/60 : 0)-s.w)*Math.min(1,dt*2)};
    const k = rig.motions[1].k, ratio = 1-2*k, hz = () => s.w/TAU;          // d/D from the cage ratio
    read = () => `shaft ${f(hz(),1)} Hz\ncage ${f(hz()*k,1)} Hz\nball spin ${f(hz()/(2*ratio)*(1-ratio*ratio),1)} Hz`;
    formulas = () => [`f_c=\\frac{f}{2}\\left(1-\\frac{d}{D}\\right)=${f(hz()*k,1)}\\,\\mathrm{Hz}`, `f_b=\\frac{D}{2d}f\\left(1-\\frac{d^2}{D^2}\\right)`, `\\frac{d}{D}=${f(ratio,3)}`];
    note = 'The balls roll round at the cage speed, a little under half the shaft speed.';
  }

  // the direction each kind turns: engines clockwise seen from the pulley end, everything else as its own entry says
  const sense = rig.kind=='engine' || rig.kind=='wankel' || rig.kind=='gearbox' || rig.kind=='conveyor' || rig.kind=='bearing' ? -1 : 1;

  function poses() {                                                   // one matrix per motion, in the file's millimetres
    const q = sense*s.u, at = rig.cyl?.length ? linkage(rig,q) : null, C0 = rig.pin;
    return rig.motions.map((m,i) => {
      if (m.t=='rod') {const c = at[m.i]; return carry(rig.cyl[m.i].P, c.P, c.a)}
      if (m.t=='piston') return move(at[m.i].moved[0], at[m.i].moved[1]);
      if (m.t=='hub') return carry(C0, turn(C0,q), at[0].a);
      if (m.t=='rotor') {const c = turn(m.c,q); return carry(m.c, c, q/3)}          // rides the eccentric and turns at a third
      if (m.t=='fork') return move(0,0,s.shift[m.shift]);
      const R = about(m.c, new T.Vector3(...m.a), s.angle[i]);
      return m.shift==null ? R : move(0,0,s.shift[m.shift]).multiply(R);
    });
  }
  function tick(dt) {                                                  // false when it stands still
    const before = s.shift.join(); step(dt);
    if (s.w<.02 && !s.on) s.w = 0;
    const du = s.w*dt/(s.slowness||1); s.u += du;
    rig.motions.forEach((m,i) => {if (m.a) s.angle[i] += (rig.kind=='engine' && m.t=='spin' ? m.k*sense : m.t=='spin' && rig.kind=='wankel' ? m.k*sense : rotate(m,i)*(rig.kind=='gearbox' || rig.kind=='conveyor' || rig.kind=='bearing' ? sense : 1))*du});
    return s.on || s.w>0 || s.shift.join()!=before;
  }
  return {id, rig, s, moving, controls, poses, tick, note, read, formulas, start:on => {s.on = on}};
}
