-- ZYGON GUILDS database. Run once in Supabase: SQL Editor -> New query -> paste -> Run.
create extension if not exists pgcrypto with schema extensions;
create table if not exists zygon_guilds (code text primary key, room uuid not null default gen_random_uuid(), owner text);
create table if not exists zygon_users (
  guild text not null references zygon_guilds, name text not null, pass_hash text not null,
  gender text check (gender in ('male','female')),
  home text check (home in ('Iron Lab','Forge Lab','Bio Lab','Wood Lab','Signal Lab')),
  ip text, token uuid not null default gen_random_uuid(), removed boolean not null default false,
  fails int not null default 0, locked_until timestamptz,
  created timestamptz not null default now(), seen timestamptz not null default now(),
  primary key (guild, name), unique (guild, home));
alter table zygon_guilds enable row level security;   -- no policies: the browser cannot read the tables,
alter table zygon_users  enable row level security;   -- only call the functions below

create or replace function zygon_login(p_name text, p_password text, p_guild text, p_gender text default null, p_home text default null)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare
  v_ip text := split_part(coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1);
  g zygon_guilds; u zygon_users;
begin
  if length(p_name) not between 2 and 24 or length(p_password) not between 6 and 72 or length(p_guild) not between 6 and 40 then
    return json_build_object('error', 'name 2-24, password 6-72, guild code 6-40 characters');
  end if;
  insert into zygon_guilds(code) values (p_guild) on conflict do nothing;
  select * into g from zygon_guilds where code = p_guild for update;          -- one join at a time
  select * into u from zygon_users where guild = p_guild and name = p_name;
  if u.name is not null then
    if u.removed then return json_build_object('error', 'the guild owner removed this name'); end if;
    if u.locked_until > now() then return json_build_object('error', 'too many wrong passwords, try again in 10 minutes'); end if;
    if u.pass_hash <> crypt(p_password, u.pass_hash) then
      update zygon_users set fails = case when u.fails >= 7 then 0 else u.fails + 1 end,
        locked_until = case when u.fails >= 7 then now() + interval '10 minutes' end where guild = p_guild and name = p_name;
      return json_build_object('error', 'wrong password');
    end if;
  elsif (select count(*) from zygon_users where guild = p_guild and not removed) >= 5 then
    return json_build_object('error', 'this guild already has 5 members');
  end if;
  if coalesce(u.gender, p_gender) is null or coalesce(u.home, p_home) is null then     -- new: ask for character and home
    return json_build_object('need', true, 'taken', (select coalesce(json_agg(home), '[]') from zygon_users where guild = p_guild and home is not null));
  end if;
  if u.home is null and exists (select 1 from zygon_users where guild = p_guild and home = p_home) then
    return json_build_object('error', 'that home was just taken, choose another');
  end if;
  if u.name is null then
    insert into zygon_users(guild, name, pass_hash, gender, home) values (p_guild, p_name, crypt(p_password, gen_salt('bf')), p_gender, p_home);
    update zygon_guilds set owner = p_name where code = p_guild and owner is null;
  end if;
  update zygon_users set gender = coalesce(gender, p_gender), home = coalesce(home, p_home), ip = v_ip, seen = now(), fails = 0, locked_until = null
    where guild = p_guild and name = p_name returning * into u;
  select * into g from zygon_guilds where code = p_guild;
  return json_build_object('room', g.room, 'ip', v_ip, 'token', u.token, 'gender', u.gender, 'home', u.home, 'owner', g.owner = u.name);
end $$;

create or replace function zygon_members(p_token uuid) returns json language sql security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('name', m.name, 'home', m.home, 'gender', m.gender, 'owner', m.name = g.owner,
           'ip', case when me.name = g.owner then m.ip end, 'seen', m.seen) order by m.created), '[]')
  from zygon_users me join zygon_guilds g on g.code = me.guild join zygon_users m on m.guild = me.guild and not m.removed
  where me.token = p_token and not me.removed
$$;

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
  if v_guild is null then return json_build_object('error', 'only the guild owner can do that'); end if;
  update zygon_users set removed = true, home = null where guild = v_guild and name = p_name and name <> (select owner from zygon_guilds where code = v_guild);
  update zygon_guilds set room = gen_random_uuid() where code = v_guild;     -- the removed person loses the meeting room
  return json_build_object('ok', true);
end $$;

revoke all on function zygon_login(text,text,text,text,text), zygon_members(uuid), zygon_set_home(uuid,text), zygon_remove(uuid,text) from public;
grant execute on function zygon_login(text,text,text,text,text), zygon_members(uuid), zygon_set_home(uuid,text), zygon_remove(uuid,text) to anon;
