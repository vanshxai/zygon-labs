// Everything "cloud" and "storage": exponent codes, the browser database, login, and the 5-person mesh.
import CONFIG from './config.js';

// ---- exponent form: v -> round(ln(v+1)/K),  back: round(e^(code*K)-1)
const K = Math.log(256)/65535;
const ENC = Uint16Array.from({length:256}, (_,v) => Math.round(Math.log(v+1)/K)), DEC = Uint8Array.from({length:65536}, (_,c) => Math.round(Math.exp(c*K)-1));
export const enc = bytes => {const c = new Uint16Array(bytes.length); for (let i=0; i<c.length; i++) c[i] = ENC[bytes[i]]; return c};
export const dec = codes => {const b = new Uint8Array(codes.length); for (let i=0; i<b.length; i++) b[i] = DEC[codes[i]]; return b};
const through = async (data, stream) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
// record = [header length][header json][deflated codes, low bytes then high bytes]
export async function zx(head, bytes) {
  const n = bytes.length, codes = enc(bytes), planes = new Uint8Array(n*2);
  for (let i=0; i<n; i++) {planes[i] = codes[i]&255; planes[n+i] = codes[i]>>8}
  const h = new TextEncoder().encode(JSON.stringify({...head, p:1})), body = await through(planes, new CompressionStream('deflate')), len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, h.length, true);
  return new Uint8Array(await new Blob([len,h,body]).arrayBuffer());
}
export async function unzx(buf) {
  const u = new Uint8Array(buf), n = new DataView(u.buffer, u.byteOffset).getUint32(0,true), head = JSON.parse(new TextDecoder().decode(u.subarray(4,4+n)));
  const raw = await through(u.subarray(4+n), new DecompressionStream('deflate')), half = raw.length/2, bytes = new Uint8Array(half);
  for (let i=0; i<half; i++) bytes[i] = DEC[raw[i] | raw[half+i]<<8];
  return {head, bytes};
}

// ---- browser database (IndexedDB): the changes a guild made, and the files they uploaded
const open = new Promise((ok,no) => {const r = indexedDB.open('zygon',1); r.onupgradeneeded = () => ['me','changes','uploads'].forEach(s => r.result.createObjectStore(s)); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error)});
const tx = async (store, mode, fn) => {const t = (await open).transaction(store,mode), r = fn(t.objectStore(store)); return new Promise((ok,no) => {t.oncomplete = () => ok(r.result); t.onerror = () => no(t.error)})};
export const db = {
  put:(s,k,v) => tx(s,'readwrite',o => o.put(v,k)), get:(s,k) => tx(s,'readonly',o => o.get(k)),
  async all(s,prefix) {const keys = await tx(s,'readonly',o => o.getAllKeys()), out = []; for (const k of keys) if (String(k).startsWith(prefix)) out.push([String(k).slice(prefix.length), await db.get(s,k)]); return out},
};

// ---- game files: downloaded once into the browser's own storage, re-fetched only when their fingerprint changes
export async function assets(progress) {
  navigator.storage?.persist?.();
  const cache = await caches.open('zygon-assets');
  let res = await fetch('manifest.json',{cache:'no-cache'}).catch(() => null);
  if (res?.ok) await cache.put('manifest.json', res.clone()); else res = await cache.match('manifest.json');
  const manifest = await res.json(), wanted = new Set(Object.entries(manifest).map(([n,h]) => new URL(`data/${n}.zx?v=${h}`, location.href).href));
  for (const r of await cache.keys()) if (r.url.includes('/data/') && !wanted.has(r.url)) await cache.delete(r);
  let fetched = 0, kept = 0;
  async function download(url, name) {                                          // counted as it arrives, so the bar moves
    const res = await fetch(url); if (!res.ok) throw new Error('missing '+name);
    const reader = res.body.getReader(), parts = [];
    for (let r; !(r = await reader.read()).done;) {parts.push(r.value); progress(r.value.length)}
    const whole = new Blob(parts); await cache.put(url, new Response(whole)); return whole.arrayBuffer();
  }
  return {
    stats:() => ({fetched, kept}),
    async get(name) {
      const url = `data/${name}.zx?v=${manifest[name]}`;
      const hit = await cache.match(url);
      if (!hit) {fetched++; return download(url, name).catch(() => download(url, name))}      // one more try on a shaky line
      kept++; const bytes = await hit.arrayBuffer(); progress(bytes.byteLength); return bytes;
    },
  };
}

// ---- accounts: name + password + guild code. With Supabase set, the database checks them and notes the IP.
export const HOMES = ['Iron Lab','Forge Lab','Bio Lab','Wood Lab','Signal Lab'];
const supabase = CONFIG.url && !CONFIG.guest && navigator.onLine ? (await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm')).createClient(CONFIG.url, CONFIG.key) : null;
async function hash(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return [...new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2', hash:'SHA-256', salt:new TextEncoder().encode(salt), iterations:100000}, key, 256))].join('.');
}
async function rpc(fn, args) {
  const {data, error} = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  if (data?.error) throw new Error(data.error);
  return data;
}
// without a server the same rules run in this browser only (test mode)
const load = async guild => await db.get('me','g:'+guild);
const listed = g => Object.entries(g.users).filter(([,u]) => !u.removed).map(([name,u]) => ({name, home:u.home, gender:u.gender, owner:name==g.owner, ip:null, active:Date.now()-u.seen<45000}));
async function localLogin(create, name, password, code, gender) {
  if (create) {let n = 1; while (await load(String(n))) n++; code = String(n)}              // 1, 2, 3 ...
  const g = create ? {owner:name, users:{}} : await load(code);
  if (!g) throw new Error('no guild has that ID');
  const mine = await hash(password, code+'/'+name), u = g.users[name];
  if (u?.removed) throw new Error('the guild leader removed this name');
  if (u && u.hash!==mine) throw new Error('wrong password');
  if (!u && listed(g).length>=5) throw new Error('this guild already has 5 members');
  const home = u ? u.home : HOMES.find(h => !listed(g).some(m => m.home==h));
  g.users[name] = {hash:mine, gender, home, seen:Date.now()};
  await db.put('me','g:'+code,g);
  return {guild:code, name, room:'local-'+code, ip:null, token:null, gender, home, owner:g.owner==name};
}
function account(name, guild, a) {
  const me = {...a, name, guild};
  const change = async fn => {const g = await load(guild); fn(g); await db.put('me','g:'+guild,g)};
  me.members = async () => {
    if (supabase) return rpc('zygon_members', {p_token:a.token});
    const g = await load(guild); if (g.users[name].removed) return [];
    g.users[name].seen = Date.now(); await db.put('me','g:'+guild,g); return listed(g);
  };
  me.setHome = async home => {
    if (supabase) await rpc('zygon_set_home', {p_token:a.token, p_home:home});
    else {if (listed(await load(guild)).some(m => m.home==home && m.name!=name)) throw new Error('that home is taken'); await change(g => g.users[name].home = home)}
    me.home = home;
  };
  me.isOpen = async () => supabase ? rpc('zygon_open', {p_token:a.token, p_open:null}) : !!(await load(guild)).open;
  me.setOpen = async open => supabase ? rpc('zygon_open', {p_token:a.token, p_open:open}) : change(g => {g.open = open});
  // visiting: remember who you are for one reload, then join the other guild's room as a visitor
  me.go = async other => {
    let room = 'local-'+other;
    if (other==guild) throw new Error('that is your own guild');
    if (supabase) room = (await rpc('zygon_visit', {p_token:a.token, p_guild:other})).room;
    else if (!(await load(other))?.open) throw new Error('that guild is not open to visitors');
    sessionStorage.setItem('zygon-visit', JSON.stringify({name, guild, a, other, room})); location.reload();
  };
  me.remove = async other => supabase ? rpc('zygon_remove', {p_token:a.token, p_name:other}) : change(g => {g.users[other].removed = true; g.users[other].home = null});
  return me;
}
// no sign-in: one local player, choices kept in this browser
function guest() {
  const kept = {gender:'male', home:'Iron Lab', ...JSON.parse(localStorage.getItem('zygon-guest')||'{}')};
  const me = {name:'Player', guild:'solo', room:'guest-'+crypto.randomUUID(), ip:null, owner:true, guest:true, ...kept};
  const save = patch => {Object.assign(me, patch); localStorage.setItem('zygon-guest', JSON.stringify({gender:me.gender, home:me.home}))};
  me.members = async () => [{name:me.name, home:me.home, gender:me.gender, owner:true, ip:null}];
  me.setHome = async home => save({home});
  me.setGender = gender => save({gender});
  return me;
}
function visiting({name, guild, a, other, room}) {
  const me = account(name, guild, a);
  const back = () => {sessionStorage.setItem('zygon-return', JSON.stringify({name, guild, a})); sessionStorage.removeItem('zygon-visit'); location.reload()};
  return Object.assign(me, {guild:other, room, owner:false, visit:true, leave:back, members:async () => [{name, gender:me.gender, here:true}]});
}
export function login() {
  const visit = JSON.parse(sessionStorage.getItem('zygon-visit')||'null'), home = JSON.parse(sessionStorage.getItem('zygon-return')||'null');
  if (visit || home) {sessionStorage.removeItem('zygon-return'); document.getElementById('login').remove(); return visit ? visiting(visit) : account(home.name, home.guild, home.a)}
  if (CONFIG.guest || !navigator.onLine) {document.getElementById('login').remove(); return guest()}
  const form = document.getElementById('login'), [name, password, code] = form.querySelectorAll('input:not([type=radio])'), gender = form.querySelector('select');
  const enter = form.querySelector('#enter'), error = form.querySelector('output'), creating = () => form.mode.value=='create';
  if (!supabase) form.querySelector('small').textContent = 'Test mode: your login and changes stay in this browser.';
  const last = JSON.parse(localStorage.getItem('zygon-last')||'{}'); name.value = last.name||''; code.value = last.guild||''; gender.value = last.gender||'';
  form.mode.value = last.guild ? 'join' : 'create';
  const show = () => {code.hidden = creating(); code.required = !creating(); enter.textContent = creating() ? 'create my guild' : 'join guild'; error.textContent = ''};
  form.querySelectorAll('[type=radio]').forEach(r => r.onchange = show); show();
  return new Promise(done => {
    let ready = null;                                                           // a new guild: show its ID before going in
    form.onsubmit = async e => {
      e.preventDefault(); if (ready) {form.remove(); return done(ready)}
      error.textContent = 'checking…'; enter.disabled = true;
      try {
        const n = name.value.trim(), c = code.value.trim().toUpperCase(), g = gender.value, create = creating();
        const a = supabase ? await rpc(create ? 'zygon_create' : 'zygon_join', {p_name:n, p_password:password.value, p_gender:g, ...(create ? {} : {p_guild:c})})
          : await localLogin(create, n, password.value, c, g);
        localStorage.setItem('zygon-last', JSON.stringify({name:n, guild:a.guild, gender:g})); password.value = '';
        const me = account(n, a.guild, a);
        if (!create) {form.remove(); return done(me)}
        ready = me; form.querySelectorAll('input, select, label, small').forEach(x => {x.hidden = true; x.required = false});
        error.textContent = `Your guild ID is ${a.guild}. Share it with up to 4 people. You are the leader.`; enter.textContent = 'enter';
      } catch (err) {error.textContent = err.message}
      enter.disabled = false;
    };
  });
}

// ---- the guild mesh: browsers talk straight to each other (WebRTC). The room channel only introduces them.
export function team(who, on) {
  const id = crypto.randomUUID(), peers = new Map();
  let stream = null, signal;
  const tell = m => signal({...m, from:id, name:who.name, gender:who.gender, visitor:!!who.visit});

  function connect(other, name, gender, visitor) {
    if (peers.has(other)) return peers.get(other);
    if (peers.size>=(visitor||who.visit ? 9 : 4) || (visitor && who.visit)) return null;       // five, plus visitors
    const pc = new RTCPeerConnection({iceServers:CONFIG.ice}), polite = id<other;
    const data = pc.createDataChannel('data',{negotiated:true,id:0}), fast = pc.createDataChannel('pos',{negotiated:true,id:1,ordered:false,maxRetransmits:0});
    const p = {pc, data, fast, name, gender, visitor, making:false, ignore:false};
    peers.set(other,p);
    pc.onnegotiationneeded = async () => {try {p.making = true; await pc.setLocalDescription(); tell({to:other, sdp:pc.localDescription})} finally {p.making = false}};
    pc.onicecandidate = e => e.candidate && tell({to:other, ice:e.candidate});
    pc.ontrack = e => on.media(other, p.name, e.streams[0]);
    pc.onconnectionstatechange = () => {if (['failed','closed'].includes(pc.connectionState)) drop(other)};
    data.onopen = () => on.join(other, p.name, p.gender, visitor);
    data.onclose = () => drop(other);
    fast.onmessage = e => on.message(other, p.name, JSON.parse(e.data));
    data.onmessage = e => on.message(other, p.name, JSON.parse(e.data));
    if (!visitor) stream?.getTracks().forEach(t => pc.addTrack(t,stream));        // your camera is for your own guild
    return p;
  }
  function drop(other) {const p = peers.get(other); if (!p) return; peers.delete(other); p.pc.close(); on.leave(other)}

  async function heard(m) {
    if (m.from===id || (m.to && m.to!==id)) return;
    if (m.hello) {if (!m.to) tell({to:m.from, hello:1}); connect(m.from, m.name, m.gender, m.visitor); return}
    const p = connect(m.from, m.name, m.gender, m.visitor); if (!p) return;
    const {pc} = p;
    if (m.sdp) {
      const clash = m.sdp.type=='offer' && (p.making || pc.signalingState!='stable');
      p.ignore = id>=m.from && clash; if (p.ignore) return;
      await pc.setRemoteDescription(m.sdp);
      if (m.sdp.type=='offer') {await pc.setLocalDescription(); tell({to:m.from, sdp:pc.localDescription})}
    } else if (m.ice) await pc.addIceCandidate(m.ice).catch(e => {if (!p.ignore) throw e});
  }

  if (supabase) {
    const channel = supabase.channel('zygon:'+who.room);
    signal = m => channel.send({type:'broadcast', event:'s', payload:m});
    channel.on('broadcast',{event:'s'}, ({payload}) => heard(payload)).subscribe(s => s=='SUBSCRIBED' && tell({hello:1}));
  } else {                                                                      // test mode: tabs of one browser
    const channel = new BroadcastChannel('zygon:'+who.room);
    signal = m => channel.postMessage(JSON.parse(JSON.stringify(m)));
    channel.onmessage = e => heard(e.data); tell({hello:1});
  }

  return {
    peers,
    send:(m, only) => peers.forEach((p,k) => (!only||k==only) && p.data.readyState=='open' && p.data.send(JSON.stringify(m))),
    position:m => peers.forEach(p => p.fast.readyState=='open' && p.fast.send(JSON.stringify(m))),
    media:(mic, camera) => stream?.getTracks().forEach(t => t.enabled = t.kind=='audio' ? mic : camera),
    async call() {
      stream ||= await navigator.mediaDevices.getUserMedia({audio:true, video:{width:320, height:240}}).catch(() => navigator.mediaDevices.getUserMedia({audio:true}));
      peers.forEach(p => p.visitor || stream.getTracks().forEach(t => p.pc.addTrack(t,stream)));
      return stream;
    },
  };
}
