-- =====================================================================
-- 🎩 The Christmas Name Hat — Supabase setup
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- Safe to re-run: it creates what's missing and replaces the functions.
--
-- Security model: every table has Row Level Security on with NO policies,
-- and the public (anon) role has no table access at all. The web page can
-- only call the hat_* functions below, which check PINs on the server.
-- PINs are stored as bcrypt hashes. Pairings are never sent to anyone
-- except the person who drew them (and the organizer's "peek" button).
-- Wish lists are private: a kid sees only their own list and, after the
-- draw, the list of the person they drew.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

create table if not exists hat_people (
  id         text primary key default substr(md5(random()::text || clock_timestamp()::text), 1, 8),
  name       text not null,
  household  text not null default '',
  grp        text not null default 'kid' check (grp in ('kid', 'adult')),
  emoji      text not null default '🎁',
  created_at timestamptz not null default now()
);
create table if not exists hat_pins (
  person_id text primary key references hat_people(id) on delete cascade,
  pin_hash  text not null
);
create table if not exists hat_ideas (
  id         text primary key default substr(md5(random()::text || clock_timestamp()::text), 1, 8),
  person_id  text not null references hat_people(id) on delete cascade,
  body       text not null,
  link       text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists hat_settings (
  id          int primary key default 1 check (id = 1),
  title       text not null default 'The Great Family Name Hat',
  budget      text not null default '',
  gift_date   text not null default '',
  adults_draw boolean not null default false,
  admin_hash  text,
  draw_done   boolean not null default false,
  draw_ts     timestamptz
);
insert into hat_settings (id) values (1) on conflict do nothing;
create table if not exists hat_pairs (
  giver    text primary key references hat_people(id) on delete cascade,
  receiver text not null references hat_people(id) on delete cascade
);
create table if not exists hat_fails (
  key          text primary key,
  n            int not null default 0,
  locked_until timestamptz
);

alter table hat_people   enable row level security;
alter table hat_pins     enable row level security;
alter table hat_ideas    enable row level security;
alter table hat_settings enable row level security;
alter table hat_pairs    enable row level security;
alter table hat_fails    enable row level security;
revoke all on hat_people, hat_pins, hat_ideas, hat_settings, hat_pairs, hat_fails from anon, authenticated;

-- ---------- helpers (not callable from the web page) ----------
create or replace function _hat_err(msg text, st int) returns jsonb
language sql immutable set search_path = public as $$ select jsonb_build_object('error', msg, 'status', st) $$;

create or replace function _hat_emojis() returns text[]
language sql immutable set search_path = public as $$
  select array['🎅','🤶','🧝','🦌','⛄','🎄','🍪','🥛','🎁','🔔','🐧','🧸','🍭','🌟','❄️','🐻‍❄️','🦊','🐶','🐱','🦄','🚀','🏈','⚾','🎮']
$$;

create or replace function _hat_clean(s text, n int) returns text
language sql immutable set search_path = public as $$ select left(btrim(regexp_replace(coalesce(s, ''), '[[:cntrl:]]', ' ', 'g')), n) $$;

create or replace function _hat_locked(k text) returns text
language plpgsql security definer set search_path = public as $$
declare u timestamptz;
begin
  select locked_until into u from hat_fails where key = k;
  if u is not null and u > now() then
    return format('Too many wrong PINs. The elves have locked this door for %s more minute(s).',
                  ceil(extract(epoch from (u - now())) / 60)::int);
  end if;
  return null;
end $$;

create or replace function _hat_fail(k text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into hat_fails (key, n) values (k, 1)
  on conflict (key) do update set
    n = case when hat_fails.locked_until is not null and hat_fails.locked_until <= now() then 1 else hat_fails.n + 1 end,
    locked_until = case when hat_fails.locked_until is not null and hat_fails.locked_until <= now() then null else hat_fails.locked_until end;
  update hat_fails set locked_until = now() + interval '10 minutes', n = 0 where key = k and n >= 6;
end $$;

create or replace function _hat_clear(k text) returns void
language sql security definer set search_path = public as $$ delete from hat_fails where key = k $$;

create or replace function _hat_auth_person(p_id text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare h text; msg text;
begin
  if not exists (select 1 from hat_people where id = p_id) then
    return _hat_err('That person isn''t on the list. Check with Elf HR.', 404);
  end if;
  msg := _hat_locked('p:' || p_id);
  if msg is not null then return _hat_err(msg, 429); end if;
  select pin_hash into h from hat_pins where person_id = p_id;
  if h is null then return _hat_err('You haven''t set a PIN yet.', 409); end if;
  if crypt(coalesce(p_pin, ''), h) <> h then
    perform _hat_fail('p:' || p_id);
    return _hat_err('Wrong PIN. Santa is watching. 👀', 401);
  end if;
  perform _hat_clear('p:' || p_id);
  return null;
end $$;

create or replace function _hat_ideas_of(p_id text) returns jsonb
language sql security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'text', body, 'link', link, 'ts', created_at)
                            order by created_at), '[]'::jsonb)
  from hat_ideas where person_id = p_id
$$;

create or replace function _hat_my_info(p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s hat_settings; me jsonb; r text;
begin
  select * into s from hat_settings where id = 1;
  select jsonb_build_object('id', id, 'name', name, 'household', household, 'group', grp, 'emoji', emoji)
    into me from hat_people where id = p_id;
  if not s.draw_done then
    return jsonb_build_object('me', me, 'giftee', null, 'inDraw', null, 'myIdeas', _hat_ideas_of(p_id), 'gifteeIdeas', '[]'::jsonb);
  end if;
  select receiver into r from hat_pairs where giver = p_id;
  if r is null then
    return jsonb_build_object('me', me, 'giftee', null, 'inDraw', false, 'myIdeas', _hat_ideas_of(p_id), 'gifteeIdeas', '[]'::jsonb);
  end if;
  -- Only the giftee's list is shared, and only with the person who drew them.
  return jsonb_build_object('me', me, 'inDraw', true, 'myIdeas', _hat_ideas_of(p_id), 'gifteeIdeas', _hat_ideas_of(r),
    'giftee', (select jsonb_build_object('id', id, 'name', name, 'emoji', emoji, 'household', household)
                 from hat_people where id = r));
end $$;

-- Draw one pool: kids, or grown-ups if enabled. No self, no same household.
create or replace function _hat_draw_pool(p_grp text, p_label text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  ids text[]; hhs text[]; n int; biggest int;
  order_g int[]; assign int[]; used boolean[]; g int; pickr int; ok boolean; t int;
begin
  select array_agg(id order by id), array_agg(lower(btrim(household)) order by id)
    into ids, hhs from hat_people where grp = p_grp;
  n := coalesce(array_length(ids, 1), 0);
  if n = 0 then return null; end if;
  if n < 2 then
    return _hat_err(format('The %s pool needs at least 2 people. One person can''t Secret Santa themselves (we checked).', p_label), 400);
  end if;
  select coalesce(max(c), 0) into biggest from (
    select count(*) c from hat_people where grp = p_grp and btrim(household) <> '' group by lower(btrim(household))) x;
  if biggest * 2 > n then
    return _hat_err(format('No valid draw for the %s: one household has more than half of them. Add kids from other households or fix the household names.', p_label), 400);
  end if;
  for t in 1..20000 loop
    order_g := (select array_agg(i order by random()) from generate_series(1, n) i);
    assign  := array_fill(0, array[n]);
    used    := array_fill(false, array[n]);
    ok := true;
    foreach g in array order_g loop
      select r into pickr from generate_series(1, n) r
       where not used[r] and r <> g and not (hhs[g] <> '' and hhs[g] = hhs[r])
       order by random() limit 1;
      if pickr is null then ok := false; exit; end if;
      assign[g] := pickr; used[pickr] := true;
    end loop;
    exit when ok;
  end loop;
  if not ok then return _hat_err('The elves couldn''t find a valid draw. Try again.', 500); end if;
  for g in 1..n loop
    insert into hat_pairs (giver, receiver) values (ids[g], ids[assign[g]]);
  end loop;
  return null;
end $$;

-- ---------- public API (called by the web page) ----------
create or replace function hat_state() returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'settings', jsonb_build_object('title', s.title, 'budget', s.budget, 'date', s.gift_date, 'adultsDraw', s.adults_draw),
    'people', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'household', p.household, 'group', p.grp, 'emoji', p.emoji,
        'claimed', exists (select 1 from hat_pins x where x.person_id = p.id)) order by p.created_at)
      from hat_people p), '[]'::jsonb),
    -- Wish lists are private: the public state only says HOW MANY ideas each person has.
    'ideaCounts', coalesce((select jsonb_object_agg(p.id, (select count(*) from hat_ideas i where i.person_id = p.id)) from hat_people p), '{}'::jsonb),
    'draw', jsonb_build_object('done', s.draw_done, 'ts', s.draw_ts),
    'adminReady', s.admin_hash is not null,
    'appVersion', 2,           -- bump when the page changes; older cached pages reload themselves
    'ideas', '{}'::jsonb,       -- empty on purpose: keeps very old cached pages from crashing
    'emojis', to_jsonb(_hat_emojis()))
  from hat_settings s where s.id = 1
$$;

create or replace function hat_claim(p_id text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare rc int;
begin
  if coalesce(p_pin, '') !~ '^\d{4}$' then return _hat_err('PIN must be exactly 4 digits.', 400); end if;
  if not exists (select 1 from hat_people where id = p_id) then
    return _hat_err('That person isn''t on the list. Check with Elf HR.', 404);
  end if;
  insert into hat_pins (person_id, pin_hash) values (p_id, crypt(p_pin, gen_salt('bf', 8)))
  on conflict (person_id) do nothing;
  get diagnostics rc = row_count;
  if rc = 0 then
    return _hat_err('Someone already set a PIN for this name. If that wasn''t you, tell Elf HR immediately. 🚨', 409);
  end if;
  return _hat_my_info(p_id);
end $$;

create or replace function hat_me(p_id text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e jsonb;
begin
  e := _hat_auth_person(p_id, p_pin);
  if e is not null then return e; end if;
  return _hat_my_info(p_id);
end $$;

create or replace function hat_ideas(p_id text, p_pin text, p_op text, p_text text, p_link text, p_idea text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e jsonb; t text; l text;
begin
  e := _hat_auth_person(p_id, p_pin);
  if e is not null then return e; end if;
  if p_op = 'add' then
    t := _hat_clean(p_text, 200);
    if t = '' then return _hat_err('Type an actual idea. ''Surprise me'' is how people end up with fruitcake.', 400); end if;
    if (select count(*) from hat_ideas where person_id = p_id) >= 25 then
      return _hat_err('25 ideas max. This is a wish list, not a Costco run.', 400);
    end if;
    l := _hat_clean(p_link, 500);
    if l <> '' and l !~* '^https://' then
      l := case when l ~* '^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(/|$)' then 'https://' || l else '' end;
    end if;
    if l ~ '\s' then l := ''; end if;
    insert into hat_ideas (person_id, body, link) values (p_id, t, l);
  elsif p_op = 'del' then
    delete from hat_ideas where id = p_idea and person_id = p_id;
  else
    return _hat_err('Unknown idea operation.', 400);
  end if;
  return jsonb_build_object('ideas', _hat_ideas_of(p_id));
end $$;

create or replace function hat_admin(p_pin text, p_op text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s hat_settings; msg text; v jsonb; nm text; pid text; e jsonb; cnt int;
begin
  select * into s from hat_settings where id = 1 for update;
  p_data := coalesce(p_data, '{}'::jsonb);

  if p_op = 'init' then
    if s.admin_hash is not null then return _hat_err('An organizer PIN already exists.', 409); end if;
    if coalesce(p_pin, '') !~ '^\d{4,8}$' then return _hat_err('Organizer PIN must be 4–8 digits.', 400); end if;
    update hat_settings set admin_hash = crypt(p_pin, gen_salt('bf', 8)) where id = 1;
    return jsonb_build_object('ok', true);
  end if;

  msg := _hat_locked('admin');
  if msg is not null then return _hat_err(msg, 429); end if;
  if s.admin_hash is null then return _hat_err('No organizer PIN set yet.', 409); end if;
  if crypt(coalesce(p_pin, ''), s.admin_hash) <> s.admin_hash then
    perform _hat_fail('admin');
    return _hat_err('Wrong organizer PIN. You are not Elf HR.', 401);
  end if;
  perform _hat_clear('admin');

  if p_op = 'check' then
    return jsonb_build_object('ok', true);

  elsif p_op = 'settings' then
    v := coalesce(p_data -> 'settings', '{}'::jsonb);
    update hat_settings set
      title       = coalesce(nullif(_hat_clean(v ->> 'title', 60), ''), 'The Great Family Name Hat'),
      budget      = _hat_clean(v ->> 'budget', 30),
      gift_date   = case when coalesce(v ->> 'date', '') ~ '^\d{4}-\d{2}-\d{2}$' then v ->> 'date' else '' end,
      adults_draw = coalesce((v ->> 'adultsDraw')::boolean, false)
    where id = 1;
    return jsonb_build_object('ok', true);

  elsif p_op = 'savePerson' then
    if s.draw_done then return _hat_err('Names are already drawn. Undo the draw before changing the list.', 409); end if;
    v := coalesce(p_data -> 'person', '{}'::jsonb);
    nm := _hat_clean(v ->> 'name', 40);
    pid := nullif(v ->> 'id', '');
    if nm = '' then return _hat_err('Every elf needs a name.', 400); end if;
    if exists (select 1 from hat_people where lower(name) = lower(nm) and id is distinct from pid) then
      return _hat_err('Two people with the same name will confuse the reindeer. Add a last initial.', 400);
    end if;
    if pid is not null then
      update hat_people set
        name = nm, household = _hat_clean(v ->> 'household', 40),
        grp = case when v ->> 'group' = 'adult' then 'adult' else 'kid' end,
        emoji = case when (v ->> 'emoji') = any (_hat_emojis()) then v ->> 'emoji' else '🎁' end
      where id = pid;
      if not found then return _hat_err('Person not found.', 404); end if;
    else
      if (select count(*) from hat_people) >= 60 then return _hat_err('60 people max.', 400); end if;
      insert into hat_people (name, household, grp, emoji) values (
        nm, _hat_clean(v ->> 'household', 40),
        case when v ->> 'group' = 'adult' then 'adult' else 'kid' end,
        case when (v ->> 'emoji') = any (_hat_emojis()) then v ->> 'emoji' else '🎁' end);
    end if;
    return jsonb_build_object('ok', true);

  elsif p_op = 'deletePerson' then
    if s.draw_done then return _hat_err('Names are already drawn. Undo the draw first.', 409); end if;
    delete from hat_people where id = p_data ->> 'id';
    return jsonb_build_object('ok', true);

  elsif p_op = 'resetPin' then
    delete from hat_pins where person_id = p_data ->> 'id';
    perform _hat_clear('p:' || (p_data ->> 'id'));
    return jsonb_build_object('ok', true);

  elsif p_op = 'draw' then
    if s.draw_done then return _hat_err('Names are already drawn. Undo first if you really must.', 409); end if;
    delete from hat_pairs;
    e := _hat_draw_pool('kid', 'kids');
    if e is not null then delete from hat_pairs; return e; end if;
    if s.adults_draw then
      e := _hat_draw_pool('adult', 'grown-ups');
      if e is not null then delete from hat_pairs; return e; end if;
    end if;
    select count(*) into cnt from hat_pairs;
    if cnt = 0 then return _hat_err('Nobody is in the draw yet. Add some kids first.', 400); end if;
    update hat_settings set draw_done = true, draw_ts = now() where id = 1;
    return jsonb_build_object('ok', true, 'count', cnt);

  elsif p_op = 'undraw' then
    delete from hat_pairs;
    update hat_settings set draw_done = false, draw_ts = null where id = 1;
    return jsonb_build_object('ok', true);

  elsif p_op = 'peek' then
    if not s.draw_done then return _hat_err('Nothing to peek at. The hat is still full.', 400); end if;
    return jsonb_build_object('pairs', coalesce((
      select jsonb_agg(jsonb_build_object('giver', g.name, 'receiver', r.name) order by g.name)
      from hat_pairs x join hat_people g on g.id = x.giver join hat_people r on r.id = x.receiver), '[]'::jsonb));
  end if;

  return _hat_err('Unknown organizer action.', 400);
end $$;

-- ---------- permissions: page may call ONLY the five hat_* functions ----------
revoke all on function
  _hat_err(text, int), _hat_emojis(), _hat_clean(text, int), _hat_locked(text), _hat_fail(text),
  _hat_clear(text), _hat_auth_person(text, text), _hat_my_info(text), _hat_ideas_of(text),
  _hat_draw_pool(text, text),
  hat_state(), hat_claim(text, text), hat_me(text, text),
  hat_ideas(text, text, text, text, text, text), hat_admin(text, text, jsonb)
from public, anon, authenticated;

grant execute on function
  hat_state(), hat_claim(text, text), hat_me(text, text),
  hat_ideas(text, text, text, text, text, text), hat_admin(text, text, jsonb)
to anon, authenticated;

-- Optional: set the organizer PIN right here instead of in the app
-- (replace 1225 with your own 4–8 digits, then run just this line):
-- update hat_settings set admin_hash = extensions.crypt('1225', extensions.gen_salt('bf', 8)) where id = 1;
