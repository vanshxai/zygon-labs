-- ZYGON GUILDS database. Run once in Supabase: SQL Editor -> New query -> paste -> Run.
create extension if not exists pgcrypto with schema extensions;
create sequence if not exists zygon_guild_id;
create table if not exists zygon_guilds (code text primary key, room uuid not null default gen_random_uuid(), owner text not null);
alter table zygon_guilds add column if not exists open boolean not null default false;   -- may other guilds visit?
create table if not exists zygon_users (
  guild text not null references zygon_guilds, name text not null, pass_hash text not null,
  gender text not null check (gender in ('male','female')),
  home text check (home in ('Iron Lab','Forge Lab','Bio Lab','Wood Lab','Signal Lab')),
  ip text, token uuid not null default gen_random_uuid(), removed boolean not null default false,
  fails int not null default 0, locked_until timestamptz,
  created timestamptz not null default now(), seen timestamptz not null default now(),
  primary key (guild, name), unique (guild, home));
alter table zygon_guilds enable row level security;   -- no policies: the browser cannot read the tables,
alter table zygon_users  enable row level security;   -- only call the functions below

create or replace function zygon_ip() returns text language sql stable as $$
  select split_part(coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1)
$$;

create or replace function zygon_session(p_guild text, p_name text) returns json language sql security definer set search_path = public as $$
  select json_build_object('guild', u.guild, 'name', u.name, 'room', g.room, 'ip', u.ip, 'token', u.token, 'gender', u.gender, 'home', u.home, 'owner', g.owner = u.name)
  from zygon_users u join zygon_guilds g on g.code = u.guild where u.guild = p_guild and u.name = p_name
$$;

-- a new guild: the database numbers it, its creator is the leader and gets the first home
create or replace function zygon_create(p_name text, p_password text, p_gender text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare v_code text;
begin
  if length(p_name) not between 2 and 24 or p_password !~ '^[0-9]{4}$' or p_gender not in ('male','female') then
    return json_build_object('error', 'name 2-24 characters, password 4 digits, and choose a gender');
  end if;
  loop
    v_code := nextval('zygon_guild_id')::text;                                 -- 1, 2, 3 ...
    exit when not exists (select 1 from zygon_guilds where code = v_code);
  end loop;
  insert into zygon_guilds(code, owner) values (v_code, p_name);
  insert into zygon_users(guild, name, pass_hash, gender, home, ip) values (v_code, p_name, crypt(p_password, gen_salt('bf')), p_gender, 'Iron Lab', zygon_ip());
  return zygon_session(v_code, p_name);
end $$;

-- join a guild by its ID, or come back to it
create or replace function zygon_join(p_name text, p_password text, p_guild text, p_gender text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare u zygon_users; v_home text;
begin
  if length(p_name) not between 2 and 24 or p_password !~ '^[0-9]{4}$' or p_gender not in ('male','female') then
    return json_build_object('error', 'name 2-24 characters, password 4 digits, and choose a gender');
  end if;
  perform 1 from zygon_guilds where code = p_guild for update;                -- one join at a time
  if not found then return json_build_object('error', 'no guild has that ID'); end if;
  select * into u from zygon_users where guild = p_guild and name = p_name;
  if u.name is not null then
    if u.removed then return json_build_object('error', 'the guild leader removed this name'); end if;
    if u.locked_until > now() then return json_build_object('error', 'too many wrong passwords, try again in 10 minutes'); end if;
    if u.pass_hash <> crypt(p_password, u.pass_hash) then
      update zygon_users set fails = case when u.fails >= 7 then 0 else u.fails + 1 end,
        locked_until = case when u.fails >= 7 then now() + interval '10 minutes' end where guild = p_guild and name = p_name;
      return json_build_object('error', 'wrong password');
    end if;
    update zygon_users set gender = p_gender, ip = zygon_ip(), seen = now(), fails = 0, locked_until = null where guild = p_guild and name = p_name;
  else
    if (select count(*) from zygon_users where guild = p_guild and not removed) >= 5 then
      return json_build_object('error', 'this guild already has 5 members');
    end if;
    select h into v_home from unnest(array['Iron Lab','Forge Lab','Bio Lab','Wood Lab','Signal Lab']) with ordinality as t(h, n)
      where not exists (select 1 from zygon_users where guild = p_guild and home = h) order by n limit 1;
    insert into zygon_users(guild, name, pass_hash, gender, home, ip) values (p_guild, p_name, crypt(p_password, gen_salt('bf')), p_gender, v_home, zygon_ip());
  end if;
  return zygon_session(p_guild, p_name);
end $$;

-- the member list; asking for it also says "I am here"
create or replace function zygon_members(p_token uuid) returns json language plpgsql security definer set search_path = public as $$
declare me zygon_users; v_owner text;
begin
  update zygon_users set seen = now() where token = p_token and not removed returning * into me;
  if me.name is null then return '[]'::json; end if;
  select owner into v_owner from zygon_guilds where code = me.guild;
  return (select json_agg(json_build_object('name', m.name, 'home', m.home, 'gender', m.gender, 'owner', m.name = v_owner,
            'ip', case when me.name = v_owner then m.ip end, 'active', m.seen > now() - interval '45 seconds') order by m.created)
          from zygon_users m where m.guild = me.guild and not m.removed);
end $$;

create or replace function zygon_set_home(p_token uuid, p_home text) returns json language plpgsql security definer set search_path = public as $$
begin
  update zygon_users set home = p_home where token = p_token and not removed;
  return json_build_object('home', p_home);
exception when unique_violation then return json_build_object('error', 'that home is taken');
end $$;

create or replace function zygon_remove(p_token uuid, p_name text) returns json language plpgsql security definer set search_path = public as $$
declare v_guild text;
begin
  select u.guild into v_guild from zygon_users u join zygon_guilds g on g.code = u.guild and g.owner = u.name where u.token = p_token;
  if v_guild is null then return json_build_object('error', 'only the guild leader can do that'); end if;
  update zygon_users set removed = true, home = null where guild = v_guild and name = p_name and name <> (select owner from zygon_guilds where code = v_guild);
  update zygon_guilds set room = gen_random_uuid() where code = v_guild;     -- the removed person loses the meeting room
  return json_build_object('ok', true);
end $$;

-- the leader opens or closes the gate to visitors (p_open null: just ask). Closing changes the room, so visitors are cut off
create or replace function zygon_open(p_token uuid, p_open boolean) returns json language plpgsql security definer set search_path = public as $$
declare g zygon_guilds;
begin
  select gg.* into g from zygon_users u join zygon_guilds gg on gg.code = u.guild and gg.owner = u.name where u.token = p_token and not u.removed;
  if g.code is null then return json_build_object('error', 'only the guild leader can do that'); end if;
  if p_open is not null then
    update zygon_guilds set open = p_open, room = case when open and not p_open then gen_random_uuid() else room end where code = g.code returning * into g;
  end if;
  return to_json(g.open);
end $$;

create or replace function zygon_visit(p_token uuid, p_guild text) returns json language plpgsql security definer set search_path = public as $$
declare g zygon_guilds;
begin
  if not exists (select 1 from zygon_users where token = p_token and not removed) then return json_build_object('error', 'sign in first'); end if;
  select * into g from zygon_guilds where code = p_guild and open;
  if g.code is null then return json_build_object('error', 'that guild is not open to visitors'); end if;
  return json_build_object('room', g.room);
end $$;

revoke all on function zygon_open(uuid,boolean), zygon_visit(uuid,text) from public;
grant execute on function zygon_open(uuid,boolean), zygon_visit(uuid,text) to anon;
revoke all on function zygon_session(text,text), zygon_create(text,text,text), zygon_join(text,text,text,text), zygon_members(uuid), zygon_set_home(uuid,text), zygon_remove(uuid,text) from public, anon, authenticated;
grant execute on function zygon_create(text,text,text), zygon_join(text,text,text,text), zygon_members(uuid), zygon_set_home(uuid,text), zygon_remove(uuid,text) to anon;
