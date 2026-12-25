-- Canyon of Glass: pilot numbers for players who finish the story, and their names in the daily Shorts.
-- Run once in the Supabase SQL Editor, after schema.sql. Running it again is safe and keeps every number and name.
--
-- For the owner, in the Table Editor, table "pilots":
--   a row with a nick and no tick is waiting for you. Set approved to true, or refused to true.
--   An approved name gets the next free daily Short by itself (short_day is the number of that Daily Run).
--   remove_day means: the player wants their name gone, but the Short of that day is already out. Delete that Short
--   on YouTube and the release daily-<number> on GitHub, then empty remove_day (set it to NULL).
--   To show a name in a later Short instead (a day's Short failed), set approved to false and then to true again.

create table if not exists public.pilots (
  player uuid primary key references auth.users (id) on delete cascade,
  no int not null unique,
  finished_on date not null default (now() at time zone 'utc')::date,
  nick text,
  approved boolean not null default false,
  refused boolean not null default false,
  short_day int unique,
  remove_day int
);
-- 2 to 16 characters in any alphabet, without control characters, < > or invisible characters
alter table public.pilots drop constraint if exists pilots_nick_check;
alter table public.pilots add constraint pilots_nick_check
  check (nick is null or (char_length(btrim(nick)) between 2 and 16 and nick !~ '[[:cntrl:]<>\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]'));

-- Numbers start at 3 and are never used twice, even when a row is deleted.
create sequence if not exists public.pilot_no start with 3;

-- Nobody reads or writes the table directly: players go through the functions below, which only touch their own row.
alter table public.pilots enable row level security;
revoke all on public.pilots from public, anon, authenticated;
revoke all on sequence public.pilot_no from public, anon, authenticated;

-- Today's Daily Run number, in UTC, the clock the Shorts are filmed by.
create or replace function public.pilot_today()
returns int language sql stable set search_path = public
as $$ select (now() at time zone 'utc')::date - date '2026-12-05' + 1; $$;

-- Your tick picks the Short: the first day after today and after every name already planned. One name a day.
create or replace function public.pilot_plan()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.refused or new.nick is null then new.approved := false; end if;
  if not new.approved then new.short_day := null;
  elsif new.short_day is null then
    select greatest(pilot_today(), coalesce(max(short_day), 0)) + 1 into new.short_day from pilots;
  end if;
  return new;
end;
$$;
drop trigger if exists pilot_plan on public.pilots;
create trigger pilot_plan before insert or update on public.pilots for each row execute function public.pilot_plan();

-- What a player may know about their own row.
create or replace function public.pilot_state(p uuid)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('no', no, 'nick', nick, 'day', coalesce(remove_day, short_day), 'state', case
    when remove_day is not null then 'removing'
    when nick is null then 'none'
    when refused then 'refused'
    when approved and short_day <= pilot_today() then 'shown'
    when approved then 'planned'
    else 'waiting' end)
  from pilots where player = p;
$$;

create or replace function public.pilot_me()
returns jsonb language sql stable security definer set search_path = public
as $$ select pilot_state(auth.uid()); $$;

-- The number: the first call gives one, every later call returns the same one.
create or replace function public.pilot_join()
returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '28000'; end if;
  if not exists (select 1 from pilots where player = auth.uid()) then
    insert into pilots (player, no) values (auth.uid(), nextval('pilot_no')) on conflict (player) do nothing;
  end if;
  return pilot_state(auth.uid());
end;
$$;

-- "Yes, show my name". A new name always waits for a new tick. Once the Short is out, the name in it stays as it is.
create or replace function public.pilot_name(p_nick text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare n text := btrim(regexp_replace(coalesce(p_nick, ''), '\s+', ' ', 'g'));
begin
  update pilots set nick = n, approved = false, refused = false
    where player = auth.uid() and remove_day is null and not (approved and short_day <= pilot_today());
  return pilot_state(auth.uid());
end;
$$;

-- "Remove my name". Before the Short is out the name is simply gone. After that it is deleted here at once, and the day
-- stays, so the owner knows which Short to delete.
create or replace function public.pilot_forget()
returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  update pilots set remove_day = case when approved and short_day <= pilot_today() then short_day else remove_day end,
      nick = null, approved = false, refused = false
    where player = auth.uid();
  return pilot_state(auth.uid());
end;
$$;

-- For the script that films the daily Short: the approved name of that day, and nothing for a day still to come.
create or replace function public.pilot_short(p_day int)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('no', no, 'nick', nick) from pilots
  where approved and nick is not null and short_day = p_day and p_day <= pilot_today();
$$;

-- For the daily reminder, which is public: how many names wait and how many Shorts have to go. Never a name, and never
-- which Short: nobody should go and look at it before it is deleted.
create or replace function public.pilots_todo()
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'waiting', count(*) filter (where nick is not null and not approved and not refused),
    'remove', count(*) filter (where remove_day is not null))
  from pilots;
$$;

revoke all on function public.pilot_today(), public.pilot_plan(), public.pilot_state(uuid), public.pilot_me(), public.pilot_join(),
  public.pilot_name(text), public.pilot_forget(), public.pilot_short(int), public.pilots_todo() from public, anon, authenticated;
grant execute on function public.pilot_me(), public.pilot_join(), public.pilot_name(text), public.pilot_forget() to authenticated;
grant execute on function public.pilot_short(int), public.pilots_todo() to anon, authenticated;

-- Tell the API about the new functions at once instead of waiting for it to notice.
notify pgrst, 'reload schema';
