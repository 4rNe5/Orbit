-- Verified scores: what the game's cloud save showed, written only by the taptap-import function.
-- A rating computed from these alone is the "verified rating" on the ranking. Scores a player
-- types in (or imports from a file) never land here, and no client role can write the table.

create table public.verified_scores (
  user_id     uuid not null references auth.users(id) on delete cascade,
  chart_id    text not null references public.charts(id) on update cascade,
  score       int  not null check (score between 0 and 1010000),
  lamp        text not null default 'none' check (lamp in ('none','fc','ap')),
  verified_at timestamptz not null default now(),
  primary key (user_id, chart_id)
);
create index verified_scores_chart_id_idx on public.verified_scores (chart_id);

alter table public.verified_scores enable row level security;
create policy "own or public profile" on public.verified_scores for select to anon, authenticated
  using (user_id = (select auth.uid())
         or exists (select 1 from public.profiles p where p.user_id = verified_scores.user_id and p.is_public));
revoke all on public.verified_scores from anon, authenticated;
grant select on public.verified_scores to anon, authenticated;

-- One game account per Orbit account (and the reverse), so a cloud save can't verify two profiles
-- and a profile can't mix two saves. Only a hash of the game account id is kept.
create table private.verified_accounts (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  account  text not null unique,
  region   text not null,
  bound_at timestamptz not null default now()
);
alter table private.verified_accounts enable row level security;
revoke all on private.verified_accounts from anon, authenticated;

-- Single-chart rating, the same piecewise rule as src/lib/core/rating.ts (chartRating).
create or replace function private.chart_rating(c numeric, s int)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when s <  500000 then greatest(c - 9999 + s * 4997::numeric / 250000, 0)
    when s <  900000 then c - 5   + (s -  500000)::numeric / 100000
    when s <  950000 then c - 1   + (s -  900000)::numeric / 50000
    when s <  980000 then c       + (s -  950000)::numeric / 30000
    when s < 1000000 then c + 1   + (s -  980000)::numeric / 20000
    when s < 1004000 then c + 2   + (s - 1000000)::numeric / 10000
    when s < 1008000 then c + 2.4 + (s - 1004000)::numeric / 4000
    else                  c + 3.4 + (least(s, 1010000) - 1008000)::numeric / 10000
  end
$$;

-- Displayed rating (best 40, weights 6/2/1, IV and IV-α of a song counted once, truncated to 3 places)
-- from a player's verified scores, or from their entered scores when p_verified is false.
create or replace function private.user_rating(p_user uuid, p_verified boolean)
returns numeric
language sql
stable
set search_path = ''
as $$
  with src as (
    select chart_id, score from public.verified_scores where p_verified and user_id = p_user
    union all
    select chart_id, score from public.scores where not p_verified and user_id = p_user
  ), r as (
    select c.song_id, c.difficulty, round(private.chart_rating(c.constant, s.score), 4) as r
    from src s join public.charts c on c.id = s.chart_id
    where not c.deleted
  ), g as (
    select max(r) as r from r
    group by song_id, case when difficulty in ('IV', 'IV-α') then 'IV' else difficulty end
  ), k as (
    select r, row_number() over (order by r desc) as n from g
  )
  select coalesce(trunc(sum(r * case when n <= 10 then 6 when n <= 20 then 2 else 1 end) / 100, 3), 0)
  from k where n <= 40
$$;
grant execute on function private.chart_rating(numeric, int) to anon, authenticated;
grant execute on function private.user_rating(uuid, boolean) to anon, authenticated;

-- Called by the taptap-import function with the service role, never by a client.
create or replace function public.record_verified_scores(p_user uuid, p_account text, p_region text, p_records jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  bound text;
  owner uuid;
  n int;
begin
  if p_user is null or coalesce(p_account, '') = '' or jsonb_typeof(p_records) <> 'array' then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;
  select account into bound from private.verified_accounts where user_id = p_user;
  if bound is not null and bound <> p_account then
    return jsonb_build_object('ok', false, 'reason', 'other_account');
  end if;
  select user_id into owner from private.verified_accounts where account = p_account;
  if owner is not null and owner <> p_user then
    return jsonb_build_object('ok', false, 'reason', 'account_taken');
  end if;
  if bound is null then
    insert into private.verified_accounts (user_id, account, region) values (p_user, p_account, coalesce(p_region, ''));
  end if;

  insert into public.verified_scores as v (user_id, chart_id, score, lamp)
  select p_user, c.id, least(max(r.score), 1010000),
         (array['none', 'fc', 'ap'])[max(case r.lamp when 'ap' then 3 when 'fc' then 2 else 1 end)]
  from jsonb_to_recordset(p_records) as r(chart_id text, score int, lamp text)
  join public.charts c on c.id = r.chart_id
  where r.score > 0
  group by c.id
  on conflict (user_id, chart_id) do update
    set score = greatest(v.score, excluded.score),
        lamp = case when array_position(array['none', 'fc', 'ap'], excluded.lamp) > array_position(array['none', 'fc', 'ap'], v.lamp)
                    then excluded.lamp else v.lamp end,
        verified_at = now();
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'count', n);
end;
$$;
revoke execute on function public.record_verified_scores(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_verified_scores(uuid, text, text, jsonb) to service_role;

-- A player may drop their own verification (wrong game account bound, starting over).
create or replace function public.reset_verification()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in';
  end if;
  delete from public.verified_scores where user_id = (select auth.uid());
  delete from private.verified_accounts where user_id = (select auth.uid());
end;
$$;
revoke execute on function public.reset_verification() from public, anon;
grant execute on function public.reset_verification() to authenticated;

-- Ranking: adds the verified rating (null when nothing was ever verified) and when it was last refreshed.
drop function public.leaderboard(int);
create function public.leaderboard(max_rows int default 100)
returns table (
  handle text,
  display_name text,
  rating numeric,
  played int,
  completion_percent numeric,
  updated_at timestamptz,
  verified_rating numeric,
  verified_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select p.handle, p.display_name, s.rating, s.played,
         case when p.show_completion then s.completion_percent end, s.created_at,
         v.rating, v.at
  from public.profiles p
  join lateral (
    select r.rating, r.played, r.completion_percent, r.created_at
    from public.rating_snapshots r
    where r.user_id = p.user_id
    order by r.created_at desc
    limit 1
  ) s on true
  left join lateral (
    select private.user_rating(p.user_id, true) as rating, max(vs.verified_at) as at
    from public.verified_scores vs
    where vs.user_id = p.user_id
    having count(*) > 0
  ) v on true
  where p.is_public
  order by s.rating desc, s.created_at asc
  limit least(greatest(max_rows, 1), 500);
$$;
grant execute on function public.leaderboard(int) to anon, authenticated;
