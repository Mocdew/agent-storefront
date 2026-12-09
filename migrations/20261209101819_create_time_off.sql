-- create time off
--
-- Closed periods (holidays, a day off) as absolute instants. No slot that
-- overlaps one is offered or bookable.

create table public.time_off (
  id          bigint generated always as identity primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  note        text check (char_length(note) <= 200),
  check (ends_at > starts_at)
);

create index time_off_business_idx on public.time_off (business_id, ends_at);

alter table public.time_off enable row level security;

create policy "time_off_select_own" on public.time_off for select to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));
create policy "time_off_insert_own" on public.time_off for insert to authenticated
  with check (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));
create policy "time_off_update_own" on public.time_off for update to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())))
  with check (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));
create policy "time_off_delete_own" on public.time_off for delete to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));

grant select, delete on public.time_off to authenticated;
grant insert (business_id, starts_at, ends_at, note) on public.time_off to authenticated;
grant update (starts_at, ends_at, note) on public.time_off to authenticated;
