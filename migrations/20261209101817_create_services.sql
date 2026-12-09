-- create services
--
-- What a business sells: name, length and price. Owners manage their own
-- through the Data API; the public page and the booking API read them in
-- server code.

create table public.services (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 100),
  description  text check (char_length(description) <= 500),
  duration_min int not null check (duration_min between 5 and 480),
  price_cents  int check (price_cents between 0 and 10000000),
  currency     text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  tags         text[] not null default '{}' check (cardinality(tags) <= 20), -- search synonyms
  active       boolean not null default true,
  sort_order   int not null default 0,
  created_at   timestamptz not null default now()
);

create index services_business_idx on public.services (business_id, sort_order);

alter table public.services enable row level security;

-- A service belongs to whoever owns its business.
create policy "services_select_own" on public.services for select to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));
create policy "services_insert_own" on public.services for insert to authenticated
  with check (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));
create policy "services_update_own" on public.services for update to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())))
  with check (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));
create policy "services_delete_own" on public.services for delete to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));

grant select, delete on public.services to authenticated;
grant insert (business_id, name, description, duration_min, price_cents, currency, tags, active, sort_order)
  on public.services to authenticated;
grant update (name, description, duration_min, price_cents, currency, tags, active, sort_order)
  on public.services to authenticated;
