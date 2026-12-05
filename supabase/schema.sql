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
