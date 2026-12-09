-- create bookings
--
-- Bookings are created only by public.book_slot(), which server code calls.
-- Customers and assistants get no direct access to this table. Owners may read
-- their own businesses' bookings and change a booking's status, nothing else.

create table public.bookings (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null references public.businesses (id) on delete cascade,
  service_id        uuid not null references public.services (id),
  starts_at         timestamptz not null,
  ends_at           timestamptz not null,
  -- ends_at plus the business's buffer at booking time: the chair is busy until then.
  blocked_until     timestamptz not null,
  customer_name     text not null check (char_length(customer_name) between 1 and 100),
  customer_contact  text not null check (char_length(customer_contact) between 3 and 200),
  notes             text check (char_length(notes) <= 500),
  status            text not null check (status in ('pending', 'confirmed', 'cancelled', 'declined')),
  source            text not null check (source in ('agent', 'web')),
  agent_client      text check (char_length(agent_client) <= 100), -- e.g. "claude-ai", if the client says
  confirmation_code text not null unique,
  request_id        text check (char_length(request_id) <= 100),  -- dedupes retries
  created_at        timestamptz not null default now(),
  check (ends_at > starts_at),
  check (blocked_until >= ends_at),
  -- The database refuses overlapping live bookings, even when two agents race.
  constraint bookings_no_overlap exclude using gist (
    business_id with =,
    tstzrange(starts_at, blocked_until) with &&
  ) where (status in ('pending', 'confirmed'))
);

create unique index bookings_request_id_key on public.bookings (business_id, request_id)
  where request_id is not null;
create index bookings_business_starts_idx on public.bookings (business_id, starts_at);
create index bookings_service_idx on public.bookings (service_id);

alter table public.bookings enable row level security;

create policy "bookings_select_own" on public.bookings for select to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));
create policy "bookings_update_own" on public.bookings for update to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())))
  with check (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));

-- Owners approve, decline or cancel; no insert or delete grant.
grant select on public.bookings to authenticated;
grant update (status) on public.bookings to authenticated;
