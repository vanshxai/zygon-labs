// An SQL database inside the player's browser (SQLite in WebAssembly, saved in IndexedDB).
// It holds the model list, every model fetched so far (still in exponent form) and the requests for new ones.
const SQLJS = 'https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/';

export async function library(db) {
  await new Promise((ok,no) => document.head.append(Object.assign(document.createElement('script'), {src:SQLJS+'sql-wasm.js', onload:ok, onerror:no})));
  const SQL = await initSqlJs({locateFile:f => SQLJS+f}), sql = new SQL.Database(await db.get('me','sqlite'));
  sql.run(`create table if not exists models(id text primary key, name text, parts int, triangles int, mm text, hash text, data blob);
           create table if not exists requests(id text primary key, who text, what text, at int, status text)`);
  const rows = (q, a=[]) => {const s = sql.prepare(q), out = []; s.bind(a); while (s.step()) out.push(s.getAsObject()); s.free(); return out};
  let timer;
  const save = () => {clearTimeout(timer); timer = setTimeout(() => db.put('me','sqlite', sql.export()), 800)};

  const catalog = await fetch('models/catalog.json',{cache:'no-cache'}).then(r => r.ok ? r.json() : null).catch(() => null);   // offline: what we have
  for (const m of catalog||[]) sql.run(`insert into models(id,name,parts,triangles,mm,hash) values(?,?,?,?,?,?)
    on conflict(id) do update set name=excluded.name, parts=excluded.parts, triangles=excluded.triangles, mm=excluded.mm,
    data=case when hash=excluded.hash then data end, hash=excluded.hash`, [m.id,m.name,m.parts,m.triangles,m.mm.join(' x '),m.hash]);
  save();

  const coming = {};                                                              // downloads under way, so none is fetched twice
  return {
    models:() => rows('select id,name,parts,triangles,mm,hash,data is not null as kept from models order by name'),
    async data(id) {                                                              // from the database, else fetched once into it
      const [row] = rows('select data,hash from models where id=?',[id]);
      if (row.data) return row.data;
      return coming[id] ||= (async () => {
        const res = await fetch(`models/${id}.zx?v=${row.hash}`); if (!res.ok) throw new Error('could not fetch '+id);
        const data = new Uint8Array(await res.arrayBuffer());
        sql.run('update models set data=? where id=?',[data,id]); save();
        return data;
      })().finally(() => delete coming[id]);
    },
    requests:() => rows('select * from requests order by at desc limit 30'),
    request(r) {sql.run('insert or ignore into requests values(?,?,?,?,?)',[r.id, String(r.who).slice(0,24), String(r.what).slice(0,200), r.at|0, 'asked']); save()},
  };
}
