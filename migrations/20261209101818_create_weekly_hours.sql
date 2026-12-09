-- create weekly hours
--
-- Opening hours as wall-clock times in the business's own time zone, so 09:00
-- stays 09:00 across daylight-saving changes. A day can have several windows
-- (a lunch break), but they may not overlap.

create table public.weekly_hours (
  id          bigint generated always as identity primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  weekday     smallint not null check (weekday between 0 and 6), -- 0 = Sunday, as extract(dow) and JS getDay()
  opens       time not null,
  closes      time not null, -- '24:00' means midnight at the end of the day
  check (opens < closes),
  constraint weekly_hours_no_overlap exclude using gist (
    business_id with =,
    weekday with =,
    tsrange(date '2000-01-01' + opens, date '2000-01-01' + closes) with &&
  )
);

-- The exclusion constraint's index starts with business_id, so it also serves
-- the foreign key and the policies.

alter table public.weekly_hours enable row level security;

create policy "weekly_hours_select_own" on public.weekly_hours for select to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));
create policy "weekly_hours_insert_own" on public.weekly_hours for insert to authenticated
  with check (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));
create policy "weekly_hours_update_own" on public.weekly_hours for update to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())))
  with check (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));
create policy "weekly_hours_delete_own" on public.weekly_hours for delete to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));

grant select, delete on public.weekly_hours to authenticated;
grant insert (business_id, weekday, opens, closes) on public.weekly_hours to authenticated;
grant update (weekday, opens, closes) on public.weekly_hours to authenticated;

-- Replaces a business's whole week in one transaction, so the editor never
-- leaves it half saved. It runs as the caller (security invoker): the policies
-- above still decide what it may delete and insert.
-- p_hours: [{"weekday": 1, "opens": "09:00", "closes": "17:00"}, ...]
create function public.replace_weekly_hours(p_business_id uuid, p_hours jsonb)
returns setof public.weekly_hours
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if jsonb_typeof(p_hours) is distinct from 'array' then
    raise exception 'p_hours must be a JSON array' using errcode = '22023';
  end if;
  if not exists (select 1 from public.businesses b
                 where b.id = p_business_id and b.owner_id = (select auth.uid())) then
    raise exception 'business not found' using errcode = 'P0002';
  end if;

  delete from public.weekly_hours where business_id = p_business_id;

  return query
  insert into public.weekly_hours (business_id, weekday, opens, closes)
  select p_business_id, (h ->> 'weekday')::smallint, (h ->> 'opens')::time, (h ->> 'closes')::time
  from jsonb_array_elements(p_hours) as h
  returning *;
end;
$$;

revoke execute on function public.replace_weekly_hours(uuid, jsonb) from public, anon;
grant execute on function public.replace_weekly_hours(uuid, jsonb) to authenticated;
