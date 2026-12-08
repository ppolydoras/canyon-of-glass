-- Canyon of Glass: the database for friend leaderboards and ghost challenges (plan phase 3).
-- Run once in the Supabase SQL Editor. Running it again is safe.
--
-- No accounts: each device signs in anonymously and gets its own id. Players only ever write their own rows;
-- nicknames, scores, grids and ghosts are readable by every signed-in player, which leaderboards and races need.

-- Players: one row per device. A nickname (2 to 16 characters, any alphabet) and nothing else.
create table if not exists public.players (
  id uuid primary key references auth.users (id) on delete cascade,
  nick text not null check (char_length(btrim(nick)) between 2 and 16 and nick !~ '[[:cntrl:]<>]'),
  created_at timestamptz not null default now()
);

-- Official Daily Run results: one per player per day, never changed afterwards.
-- grid holds one digit per gate (3 Perfect, 2 gate, 1 clipped, 0 missed); ghost is the encoded flight recording.
create table if not exists public.daily_runs (
  player uuid not null references public.players (id) on delete cascade,
  day int not null,
  score int not null check (score between 0 and 2000000000),
  sector int not null check (sector between 0 and 999),
  gates int not null check (gates between 0 and 9999),
  perf int not null,
  grid text not null,
  ghost text check (char_length(ghost) <= 200000),
  created_at timestamptz not null default now(),
  primary key (player, day),
  check (perf between 0 and gates)
);
-- one digit per gate, at most 2000 (a Postgres pattern cannot count past 255, so the length is checked separately)
alter table public.daily_runs drop constraint if exists daily_runs_grid_check;
alter table public.daily_runs add constraint daily_runs_grid_check check (grid ~ '^[0-3]*$' and char_length(grid) <= 2000);
create index if not exists daily_runs_day_score on public.daily_runs (day, score desc);

-- Friend groups, joined through a link that carries the group's code.
create table if not exists public.groups (
  code text primary key check (code ~ '^[a-z0-9]{8}$'),
  name text not null check (char_length(name) between 1 and 32),
  owner uuid not null references public.players (id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.group_members (
  code text not null references public.groups (code) on delete cascade,
  player uuid not null references public.players (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (code, player)
);

-- Table access for signed-in players (newer Supabase projects do not grant this automatically).
-- What each player may actually touch is narrowed further by the row rules below.
grant usage on schema public to authenticated;
grant select on public.players, public.daily_runs, public.groups, public.group_members to authenticated;
grant insert, update on public.players to authenticated;
grant insert on public.daily_runs to authenticated;
grant insert on public.groups to authenticated;
grant insert, delete on public.group_members to authenticated;

alter table public.players enable row level security;
alter table public.daily_runs enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;

-- Players: everyone signed in can read nicknames; each player creates and renames only their own row.
drop policy if exists "read players" on public.players;
create policy "read players" on public.players for select to authenticated using (true);
drop policy if exists "create own player" on public.players;
create policy "create own player" on public.players for insert to authenticated with check (id = auth.uid());
drop policy if exists "rename own player" on public.players;
create policy "rename own player" on public.players for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Runs: readable by all; each player submits their own, once per day, and only for the current route.
-- Day N is the player's local date minus 2026-12-05, plus 1; time zones put it within a day of the server's date.
drop policy if exists "read runs" on public.daily_runs;
create policy "read runs" on public.daily_runs for select to authenticated using (true);
drop policy if exists "submit own run" on public.daily_runs;
create policy "submit own run" on public.daily_runs for insert to authenticated
  with check (
    player = auth.uid()
    and day between (current_date - date '2026-12-05') and (current_date - date '2026-12-05') + 2
  );

-- Groups: readable by code; anyone signed in can create one; members join and leave only themselves.
drop policy if exists "read groups" on public.groups;
create policy "read groups" on public.groups for select to authenticated using (true);
drop policy if exists "create group" on public.groups;
create policy "create group" on public.groups for insert to authenticated with check (owner = auth.uid());
drop policy if exists "read members" on public.group_members;
create policy "read members" on public.group_members for select to authenticated using (true);
drop policy if exists "join group" on public.group_members;
create policy "join group" on public.group_members for insert to authenticated with check (player = auth.uid());
drop policy if exists "leave group" on public.group_members;
create policy "leave group" on public.group_members for delete to authenticated using (player = auth.uid());

-- A group's board for one day: each member who flew it, best first. Ghosts are fetched separately, on demand.
create or replace function public.group_board(p_code text, p_day int)
returns table (player uuid, nick text, score int, sector int, gates int, perf int, grid text)
language sql stable security invoker set search_path = public
as $$
  select r.player, p.nick, r.score, r.sector, r.gates, r.perf, r.grid
  from group_members m
  join daily_runs r on r.player = m.player and r.day = p_day
  join players p on p.id = r.player
  where m.code = p_code
  order by r.score desc
  limit 100;
$$;
grant execute on function public.group_board(text, int) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Detailed play statistics (plan phase 5). Only from players who said yes in the game. A random id per device,
-- not the sign-in id; no names. Anyone can add events; nobody can read them back except through game_stats below,
-- which returns totals only.
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  device uuid not null,
  session uuid not null,
  kind text not null check (kind in ('visit','run_start','run_end','share','clip','league','install','leave')),
  ref text not null default '' check (char_length(ref) <= 32),
  first_ref text not null default '' check (char_length(first_ref) <= 32),
  day int,
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) <= 2000),
  v text not null default '' check (char_length(v) <= 16)
);
create index if not exists events_at on public.events (at);
create index if not exists events_device_at on public.events (device, at);
alter table public.events enable row level security;
revoke all on public.events from anon, authenticated;
grant insert (device, session, kind, ref, first_ref, day, data, v) on public.events to anon, authenticated;
drop policy if exists "add events" on public.events;
create policy "add events" on public.events for insert to anon, authenticated with check (true);

-- ---------------------------------------------------------------------------------------------------------------
-- Daily totals, from every player who has not said no: counters only. No ID of any kind, no row per visit; each call
-- adds 1 to a counter for today (UTC). The game sends: visits (by channel, phone or computer), runs started (by mode),
-- runs finished (by mode and length band), sector reached, gates passed (first runs and later ones, and whether the
-- clock ran out or the player ended it), shares, installs, and where sessions ended (with gates passed when mid-flight).
create table if not exists public.tallies (
  day date not null,
  kind text not null,
  ref text not null default '',
  mode text not null default '',
  bucket text not null default '',
  n bigint not null default 0,
  primary key (day, kind, ref, mode, bucket)
);
alter table public.tallies enable row level security;
revoke all on public.tallies from anon, authenticated;

create or replace function public.tally(p_items jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare it jsonb; k text; r text; m text; b text; c int := 0; d date := (now() at time zone 'utc')::date;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then return; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    c := c + 1;
    exit when c > 20;
    continue when jsonb_typeof(it) <> 'object';
    k := it->>'kind'; r := coalesce(it->>'ref', ''); m := coalesce(it->>'mode', ''); b := coalesce(it->>'bucket', '');
    continue when k is null or k not in ('visit', 'run_start', 'run_end', 'run_sector', 'run_gates', 'share', 'install', 'leave');
    continue when r !~ '^[a-z0-9-]{0,32}$' or m !~ '^[a-z ]{0,16}$' or b !~ '^[a-z0-9+-]{0,8}$';
    insert into tallies (day, kind, ref, mode, bucket, n) values (d, k, r, m, b, 1)
      on conflict (day, kind, ref, mode, bucket) do update set n = tallies.n + 1;
  end loop;
end;
$$;
revoke all on function public.tally(jsonb) from public;
grant execute on function public.tally(jsonb) to anon, authenticated;

-- Totals for the stats page (stats.html): players per day, returning players, channels, run length, where sessions end.
-- Days are UTC. Returns numbers only, never individual events.
create or replace function public.game_stats(p_days int default 30)
returns jsonb
language sql stable security definer set search_path = public
as $$
  with span as (select least(greatest(coalesce(p_days, 30), 1), 120) as n),
  days as (
    select generate_series((now() at time zone 'utc')::date - (n - 1), (now() at time zone 'utc')::date, interval '1 day')::date as day from span
  ),
  ev as (
    select e.*, (e.at at time zone 'utc')::date as dday from events e, span where e.at >= now() - make_interval(days => n + 8)
  ),
  firsts as (select device, min((at at time zone 'utc')::date) as first_day from events group by device),
  per_day as (
    select d.day,
      count(distinct e.device) as players,
      count(distinct e.device) filter (where f.first_day = d.day) as new_players,
      count(*) filter (where e.kind = 'run_end') as runs,
      count(*) filter (where e.kind = 'share') as shares
    from days d left join ev e on e.dday = d.day left join firsts f on f.device = e.device
    group by d.day
  ),
  cohorts as (
    select f.first_day as day, count(*) as new_players,
      count(*) filter (where exists (select 1 from events x where x.device = f.device and (x.at at time zone 'utc')::date = f.first_day + 1)) as next_day,
      count(*) filter (where exists (select 1 from events x where x.device = f.device and (x.at at time zone 'utc')::date between f.first_day + 1 and f.first_day + 7)) as within_week
    from firsts f where f.first_day >= (select min(day) from days) group by f.first_day
  ),
  devices as (
    select device,
      coalesce(nullif((array_agg(first_ref order by at))[1], ''), 'direct') as channel,
      count(distinct dday) > 1 as returned,
      count(*) filter (where kind = 'run_end') as runs
    from ev group by device
  ),
  channels as (
    select channel, count(*) as players, count(*) filter (where returned) as returned from devices group by channel order by 2 desc limit 15
  ),
  ends as (
    select coalesce(data->>'mode', '?') as place, count(*) as sessions from ev where kind = 'leave' group by 1 order by 2 desc limit 12
  ),
  runs as (
    select (data->>'secs')::numeric as secs, (data->>'sector')::int as sector from ev where kind = 'run_end'
  ),
  tl as (select t.* from tallies t where t.day >= (select min(day) from days)),
  t_days as (
    select d.day,
      coalesce(sum(t.n) filter (where t.kind = 'visit'), 0) as visits,
      coalesce(sum(t.n) filter (where t.kind = 'run_start'), 0) as runs_started,
      coalesce(sum(t.n) filter (where t.kind = 'run_end'), 0) as runs,
      coalesce(sum(t.n) filter (where t.kind = 'share'), 0) as shares,
      coalesce(sum(t.n) filter (where t.kind = 'install'), 0) as installs
    from days d left join tl t on t.day = d.day
    group by d.day
  )
  select jsonb_build_object(
    'days', (select jsonb_agg(to_jsonb(p) order by p.day) from per_day p),
    'cohorts', (select coalesce(jsonb_agg(to_jsonb(c) order by c.day), '[]'::jsonb) from cohorts c),
    'channels', (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) from channels c),
    'session_ends', (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from ends s),
    'funnel', (select jsonb_build_object('players', count(*), 'one_run', count(*) filter (where runs >= 1),
                 'two_runs', count(*) filter (where runs >= 2), 'five_runs', count(*) filter (where runs >= 5)) from devices),
    'run_seconds_median', (select percentile_cont(.5) within group (order by secs) from runs),
    'sectors', (select coalesce(jsonb_agg(jsonb_build_object('sector', sector + 1, 'runs', n) order by sector), '[]'::jsonb)
                from (select sector, count(*) as n from runs where sector is not null group by sector) s),
    'totals', jsonb_build_object(
      'days', (select jsonb_agg(to_jsonb(t) order by t.day) from t_days t),
      'channels', (select coalesce(jsonb_agg(jsonb_build_object('channel', channel, 'visits', n) order by n desc), '[]'::jsonb)
                   from (select coalesce(nullif(ref, ''), 'direct') as channel, sum(n) as n from tl where kind = 'visit' group by 1 order by 2 desc limit 15) x),
      'devices', (select coalesce(jsonb_agg(jsonb_build_object('device', mode, 'visits', n) order by n desc), '[]'::jsonb)
                  from (select mode, sum(n) as n from tl where kind = 'visit' group by 1) x),
      'modes', (select coalesce(jsonb_agg(jsonb_build_object('mode', mode, 'runs', n) order by n desc), '[]'::jsonb)
                from (select mode, sum(n) as n from tl where kind = 'run_start' group by 1) x),
      'lengths', (select coalesce(jsonb_agg(jsonb_build_object('band', bucket, 'runs', n)), '[]'::jsonb)
                  from (select bucket, sum(n) as n from tl where kind = 'run_end' group by 1) x),
      'sectors', (select coalesce(jsonb_agg(jsonb_build_object('sector', bucket, 'runs', n)), '[]'::jsonb)
                  from (select bucket, sum(n) as n from tl where kind = 'run_sector' group by 1) x),
      'session_ends', (select coalesce(jsonb_agg(jsonb_build_object('place', mode, 'sessions', n) order by n desc), '[]'::jsonb)
                       from (select mode, sum(n) as n from tl where kind = 'leave' group by 1 order by 2 desc limit 12) x),
      'run_gates', (select coalesce(jsonb_agg(jsonb_build_object('kind', mode, 'gates', bucket, 'runs', n)), '[]'::jsonb)
                    from (select mode, bucket, sum(n) as n from tl where kind = 'run_gates' group by 1, 2) x),
      'leave_gates', (select coalesce(jsonb_agg(jsonb_build_object('gates', bucket, 'sessions', n)), '[]'::jsonb)
                      from (select bucket, sum(n) as n from tl where kind = 'leave' and bucket <> '' group by 1) x)
    ),
    'updated', now()
  );
$$;
revoke all on function public.game_stats(int) from public;
grant execute on function public.game_stats(int) to anon, authenticated;
