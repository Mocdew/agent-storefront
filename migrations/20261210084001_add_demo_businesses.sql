-- add demo businesses
--
-- Demo businesses let anyone try the product without signing up: book on
-- their pages or through an assistant, then watch the booking arrive in the
-- read-only owner view at /demo. They are seeded by scripts/demo-seed.sql,
-- named "(Demo)", and their descriptions say bookings there are practice.
--
-- is_demo is set only by that seed, as amplify_admin: owners get no insert or
-- update grant on it, so no one can turn their own business into a demo
-- (which /demo would show, and the daily clean-up would empty).
--
-- private.refresh_demo() keeps the demos alive and tidy. The daily cron
-- (/api/cron/daily) and the seed call it. It lives in a schema of its own,
-- which the Data API doesn't serve, and no app role may use it.

alter table public.businesses add column is_demo boolean not null default false;

create schema if not exists private;
revoke all on schema private from public;

-- Sample bookings for today and the next three days at each demo business,
-- so the owner view never looks empty; then it removes what visitors leave:
-- their bookings a day after the appointment ends (or a day after a
-- cancellation), and assistant events after 30 days. Sample bookings use
-- request ids 'demo-sample-<date>-<n>', so running it again adds nothing, and
-- a slot a visitor already booked is skipped. Returns what it did.
create function private.refresh_demo(p_now timestamptz default now())
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_deleted_bookings int;
  v_deleted_events   int;
  v_added            int;
begin
  delete from public.bookings bk
   using public.businesses b
   where b.id = bk.business_id and b.is_demo
     and (bk.ends_at < p_now - interval '1 day'
          or (bk.status in ('cancelled', 'declined') and bk.created_at < p_now - interval '1 day'));
  get diagnostics v_deleted_bookings = row_count;

  delete from public.agent_events e
   using public.businesses b
   where b.id = e.business_id and b.is_demo
     and e.created_at < p_now - interval '30 days';
  get diagnostics v_deleted_events = row_count;

  with plan(n, at_local, customer, via_assistant) as (
    values (1, time '10:00', 'Jordan Price', true),
           (2, time '11:30', 'Sam Rivera',   false),
           (3, time '14:00', 'Alex Turner',  true),
           (4, time '16:30', 'Chris Moreno', false)
  ),
  candidate as (
    select b.id as business_id, b.booking_mode, b.buffer_min, s.id as service_id, p.n, p.customer, p.via_assistant,
           d.local_date,
           ((d.local_date + p.at_local) at time zone b.timezone) as starts_at,
           ((d.local_date + p.at_local) at time zone b.timezone) + make_interval(mins => s.duration_min) as ends_at,
           p.at_local, s.duration_min
      from public.businesses b
      cross join plan p
      cross join lateral (
        select ((p_now at time zone b.timezone)::date + offset_days) as local_date
          from generate_series(0, 3) as offset_days
      ) d
      join lateral (
        select sv.id, sv.duration_min
          from public.services sv
         where sv.business_id = b.id and sv.active
         order by sv.sort_order, sv.name
         offset ((p.n - 1) % greatest(1, (select count(*) from public.services c where c.business_id = b.id and c.active)))
         limit 1
      ) s on true
     where b.is_demo and b.published
  ),
  inserted as (
    insert into public.bookings
      (business_id, service_id, starts_at, ends_at, blocked_until, customer_name, customer_contact,
       status, source, agent_client, confirmation_code, request_id)
    select c.business_id, c.service_id, c.starts_at, c.ends_at,
           c.ends_at + make_interval(mins => c.buffer_min),
           c.customer, 'sample@example.com',
           case when c.booking_mode = 'approve' and c.n % 2 = 1 then 'pending' else 'confirmed' end,
           case when c.via_assistant then 'agent' else 'web' end,
           case when c.via_assistant then 'Sample assistant/1.0' end,
           public.new_confirmation_code(),
           'demo-sample-' || c.local_date || '-' || c.n
      from candidate c
     where exists (
             select 1 from public.weekly_hours w
              where w.business_id = c.business_id
                and w.weekday = extract(dow from c.local_date)
                and w.opens <= c.at_local
                and (w.closes = time '24:00' or c.at_local + make_interval(mins => c.duration_min) <= w.closes))
       and not exists (
             select 1 from public.time_off t
              where t.business_id = c.business_id
                and tstzrange(t.starts_at, t.ends_at) && tstzrange(c.starts_at, c.ends_at))
    on conflict do nothing
    returning business_id, agent_client, source
  ),
  events as (
    insert into public.agent_events (business_id, tool, agent_client, outcome, created_at)
    select i.business_id, e.tool, i.agent_client, e.outcome, p_now - e.ago
      from inserted i
      cross join (values ('get_business', 'ok', interval '3 minutes'),
                         ('check_availability', 'ok', interval '2 minutes'),
                         ('book_appointment', 'confirmed', interval '1 minute')) as e(tool, outcome, ago)
     where i.source = 'agent'
    returning 1
  )
  select count(*) into v_added from inserted;

  return jsonb_build_object('deleted_bookings', v_deleted_bookings, 'deleted_events', v_deleted_events,
                            'added_sample_bookings', v_added);
end;
$$;

revoke all on function private.refresh_demo(timestamptz) from public;
