-- create businesses
--
-- One row per bookable business. The owner edits it through the Data API with
-- their own JWT, so row level security limits them to their own rows. Customers
-- and assistants never read this table directly: public pages and the booking
-- API read it in server code and pick the fields they publish.

-- True when Postgres knows the IANA time zone name. Used by the check
-- constraint below, so a typo can't break every slot calculation later.
create function public.is_valid_timezone(tz text)
returns boolean
language sql
immutable
strict
set search_path = ''
as $$
  select exists (select 1 from pg_catalog.pg_timezone_names where name = tz)
$$;

revoke execute on function public.is_valid_timezone(text) from public, anon;
grant execute on function public.is_valid_timezone(text) to authenticated, service_role;

create table public.businesses (
  id            uuid primary key default gen_random_uuid(),
  owner_id      text not null default auth.uid() references auth."user"(id) on delete cascade,
  slug          text not null unique
                check (slug ~ '^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$'),
  name          text not null check (char_length(name) between 1 and 100),
  category      text not null check (char_length(category) between 1 and 50),
  description   text check (char_length(description) <= 1000),
  phone         text check (char_length(phone) <= 40),
  email         text check (char_length(email) <= 200),
  website       text check (char_length(website) <= 300),
  address       text check (char_length(address) <= 200),
  city          text check (char_length(city) <= 100),
  region        text check (char_length(region) <= 100),
  postal_code   text check (char_length(postal_code) <= 20),
  country       text check (char_length(country) <= 60),
  lat           double precision check (lat between -90 and 90),
  lng           double precision check (lng between -180 and 180),
  timezone      text not null check (public.is_valid_timezone(timezone)),
  booking_mode  text not null default 'auto' check (booking_mode in ('auto', 'approve')),
  lead_time_min int not null default 60 check (lead_time_min between 0 and 10080),
  horizon_days  int not null default 30 check (horizon_days between 1 and 365),
  buffer_min    int not null default 0 check (buffer_min between 0 and 240),
  -- Start times fall on this grid, counted from each opening time.
  slot_step_min int not null default 15 check (slot_step_min in (5, 10, 15, 20, 30, 60)),
  published     boolean not null default false,
  created_at    timestamptz not null default now()
);

create index businesses_owner_idx on public.businesses (owner_id);

alter table public.businesses enable row level security;

create policy "businesses_select_own" on public.businesses for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "businesses_insert_own" on public.businesses for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "businesses_update_own" on public.businesses for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "businesses_delete_own" on public.businesses for delete
  to authenticated using ((select auth.uid()) = owner_id);

-- Owners may set every column except the key, the owner and the creation time.
grant select, delete on public.businesses to authenticated;
grant insert (slug, name, category, description, phone, email, website, address, city,
              region, postal_code, country, lat, lng, timezone, booking_mode,
              lead_time_min, horizon_days, buffer_min, slot_step_min, published)
  on public.businesses to authenticated;
grant update (slug, name, category, description, phone, email, website, address, city,
              region, postal_code, country, lat, lng, timezone, booking_mode,
              lead_time_min, horizon_days, buffer_min, slot_step_min, published)
  on public.businesses to authenticated;
