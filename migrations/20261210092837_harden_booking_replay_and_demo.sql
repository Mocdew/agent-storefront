-- harden booking replay and demo
--
-- 1. book_slot(): a retry (same request_id) returns the existing booking only
--    when the contact matches. Before, anyone who knew a business, any of its
--    service ids and a booking's request_id got that booking's confirmation
--    code back, and from the booking page's API its manage link. Demo sample
--    bookings have predictable request ids, and an assistant may make up a
--    guessable one. Demo businesses also skip the 3-bookings-per-contact cap.
--    Everything else is as in 20261209104742_serialize_bookings_per_business.
-- 2. businesses.category must look like a category value ("hair-salon"). The
--    UI only offers those, but the Data API took any text, line breaks
--    included, and it reaches llms.txt and the MCP tools. NOT VALID: existing
--    rows aren't checked, new writes are.
-- 3. private.refresh_demo(): visitors' demo bookings go a day after they were
--    made (not a day after they end, which for a booking weeks ahead let it
--    sit there); sample request ids no longer depend on the session's
--    DateStyle; each demo business is locked as book_slot() locks it before
--    samples are added; sample events are never dated in the future.

create or replace function public.book_slot(
  p_slug             text,
  p_service_id       uuid,
  p_starts_at        timestamptz,
  p_customer_name    text,
  p_customer_contact text,
  p_notes            text default null,
  p_source           text default 'web',
  p_agent_client     text default null,
  p_request_id       text default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_business    public.businesses%rowtype;
  v_service     public.services%rowtype;
  v_booking     public.bookings%rowtype;
  v_name        text := nullif(btrim(p_customer_name), '');
  v_contact     text := nullif(btrim(p_customer_contact), '');
  v_notes       text := nullif(btrim(p_notes), '');
  v_client      text := nullif(btrim(p_agent_client), '');
  v_request_id  text := nullif(btrim(p_request_id), '');
  v_ends_at     timestamptz;
  v_local_start timestamp;
  v_local_end   timestamp;
  v_day         date;
  v_constraint  text;
  v_attempts    int := 0;
begin
  if p_slug is null or p_service_id is null or p_starts_at is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_input',
      'message', 'The business slug, the service id and the start time are required.');
  end if;
  if v_name is null or char_length(v_name) > 100 then
    return jsonb_build_object('ok', false, 'error', 'invalid_input',
      'message', 'Give the customer''s name (1 to 100 characters).');
  end if;
  if v_contact is null or char_length(v_contact) not between 3 and 200 then
    return jsonb_build_object('ok', false, 'error', 'invalid_input',
      'message', 'Give a phone number or email address for the customer (3 to 200 characters).');
  end if;
  if char_length(v_notes) > 500 then
    return jsonb_build_object('ok', false, 'error', 'invalid_input',
      'message', 'Notes can be at most 500 characters.');
  end if;
  if p_source is null or p_source not in ('agent', 'web') then
    return jsonb_build_object('ok', false, 'error', 'invalid_input',
      'message', 'The source must be "agent" or "web".');
  end if;
  if char_length(v_client) > 100 or char_length(v_request_id) > 100 then
    return jsonb_build_object('ok', false, 'error', 'invalid_input',
      'message', 'agent_client and request_id can be at most 100 characters.');
  end if;

  select * into v_business from public.businesses b where b.slug = p_slug and b.published;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'business_not_found',
      'message', 'No published business has that slug.');
  end if;

  select * into v_service from public.services s
   where s.id = p_service_id and s.business_id = v_business.id and s.active;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'service_not_found',
      'message', 'This business does not offer that service.');
  end if;

  -- One booking attempt per business at a time. Without this, two inserts of
  -- overlapping bookings can each wait for the other's uncommitted row in the
  -- exclusion constraint check, and Postgres breaks that deadlock after
  -- deadlock_timeout (1 s) by failing one of them with an error. Serialized,
  -- the later attempt sees the committed booking and gets slot_taken at once.
  -- It also keeps the per-contact limit below exact under concurrent requests.
  -- The lock is released when the caller's transaction ends.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('book_slot:' || v_business.id::text, 0));

  -- A retry of a request that already booked gets the same booking back, but
  -- only for the same customer contact: a request_id alone must not hand a
  -- stranger someone else's confirmation code (and with it the manage link).
  if v_request_id is not null then
    select * into v_booking from public.bookings bk
     where bk.business_id = v_business.id and bk.request_id = v_request_id;
    if found then
      if lower(v_booking.customer_contact) <> lower(v_contact) then
        return jsonb_build_object('ok', false, 'error', 'request_id_reused',
          'message', 'That request_id was already used for another booking at this business. Make up a new one.');
      end if;
      return jsonb_build_object('ok', true, 'replayed', true, 'booking', jsonb_build_object(
        'id', v_booking.id, 'confirmation_code', v_booking.confirmation_code,
        'status', v_booking.status, 'service_id', v_booking.service_id,
        'starts_at', v_booking.starts_at, 'ends_at', v_booking.ends_at));
    end if;
  end if;

  if p_starts_at < now() + make_interval(mins => v_business.lead_time_min) then
    return jsonb_build_object('ok', false, 'error', 'too_soon',
      'message', format('Bookings must start at least %s minutes from now.', v_business.lead_time_min));
  end if;
  if p_starts_at > now() + make_interval(hours => v_business.horizon_days * 24) then
    return jsonb_build_object('ok', false, 'error', 'too_far',
      'message', format('Bookings open at most %s days ahead.', v_business.horizon_days));
  end if;

  v_ends_at     := p_starts_at + make_interval(mins => v_service.duration_min);
  v_local_start := p_starts_at at time zone v_business.timezone;
  v_local_end   := v_ends_at at time zone v_business.timezone;
  v_day         := v_local_start::date;

  if not exists (
    select 1 from public.weekly_hours w
     where w.business_id = v_business.id
       and w.weekday = extract(dow from v_day)
       and v_local_start >= v_day + w.opens
       and v_local_end <= v_day + w.closes
       and mod(extract(epoch from v_local_start - (v_day + w.opens)), v_business.slot_step_min * 60) = 0
  ) then
    return jsonb_build_object('ok', false, 'error', 'outside_hours',
      'message', 'That is not an open start time for this service. Check availability for open times.');
  end if;

  if exists (
    select 1 from public.time_off t
     where t.business_id = v_business.id
       and t.starts_at < v_ends_at and t.ends_at > p_starts_at
  ) then
    return jsonb_build_object('ok', false, 'error', 'closed',
      'message', 'The business is closed at that time. Check availability for open times.');
  end if;

  -- Not at demo businesses: visitors there all type made-up example.com
  -- addresses, and the cap would let a few of them lock the demo for a day.
  if not v_business.is_demo and (select count(*) from public.bookings bk
       where bk.business_id = v_business.id
         and lower(bk.customer_contact) = lower(v_contact)
         and bk.status in ('pending', 'confirmed')
         and bk.created_at > now() - interval '24 hours') >= 3 then
    return jsonb_build_object('ok', false, 'error', 'limit_reached',
      'message', 'This contact already made 3 bookings here in the last 24 hours.');
  end if;

  loop
    v_attempts := v_attempts + 1;
    begin
      insert into public.bookings (business_id, service_id, starts_at, ends_at, blocked_until,
                                   customer_name, customer_contact, notes, status, source,
                                   agent_client, confirmation_code, request_id)
      values (v_business.id, v_service.id, p_starts_at, v_ends_at,
              v_ends_at + make_interval(mins => v_business.buffer_min),
              v_name, v_contact, v_notes,
              case v_business.booking_mode when 'approve' then 'pending' else 'confirmed' end,
              p_source, v_client, public.new_confirmation_code(), v_request_id)
      returning * into v_booking;
      exit;
    exception
      when exclusion_violation or deadlock_detected then
        -- deadlock_detected: a conflicting row from outside book_slot() (an
        -- owner restoring a cancelled booking) was in flight; treat it as taken.
        return jsonb_build_object('ok', false, 'error', 'slot_taken',
          'message', 'That time was just taken. Check availability for the nearest open times.');
      when unique_violation then
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint = 'bookings_request_id_key' then
          -- The same request raced itself; return the booking the other call made.
          select * into v_booking from public.bookings bk
           where bk.business_id = v_business.id and bk.request_id = v_request_id;
          if lower(v_booking.customer_contact) <> lower(v_contact) then
            return jsonb_build_object('ok', false, 'error', 'request_id_reused',
              'message', 'That request_id was already used for another booking at this business. Make up a new one.');
          end if;
          return jsonb_build_object('ok', true, 'replayed', true, 'booking', jsonb_build_object(
            'id', v_booking.id, 'confirmation_code', v_booking.confirmation_code,
            'status', v_booking.status, 'service_id', v_booking.service_id,
            'starts_at', v_booking.starts_at, 'ends_at', v_booking.ends_at));
        elsif v_constraint = 'bookings_confirmation_code_key' and v_attempts < 5 then
          null; -- a code collision: loop and draw another
        else
          raise;
        end if;
    end;
  end loop;

  return jsonb_build_object('ok', true, 'replayed', false, 'booking', jsonb_build_object(
    'id', v_booking.id, 'confirmation_code', v_booking.confirmation_code,
    'status', v_booking.status, 'service_id', v_booking.service_id,
    'starts_at', v_booking.starts_at, 'ends_at', v_booking.ends_at));
end;
$$;

-- CREATE OR REPLACE keeps the existing privileges; restated so this file reads alone.
revoke execute on function public.book_slot(text, uuid, timestamptz, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.book_slot(text, uuid, timestamptz, text, text, text, text, text, text)
  to service_role;

alter table public.businesses
  add constraint businesses_category_format check (category ~ '^[a-z0-9]+(-[a-z0-9]+)*$') not valid;

create or replace function private.refresh_demo(p_now timestamptz default now())
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_business         record;
  v_deleted_bookings int;
  v_deleted_events   int;
  v_added            int;
begin
  -- Lock the demo businesses as book_slot() does, in a fixed order, so adding
  -- samples never races a visitor's booking.
  for v_business in select b.id from public.businesses b where b.is_demo order by b.id loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('book_slot:' || v_business.id::text, 0));
  end loop;

  delete from public.bookings bk
   using public.businesses b
   where b.id = bk.business_id and b.is_demo
     and (bk.ends_at < p_now - interval '1 day'
          or ((bk.request_id is null or bk.request_id not like 'demo-sample-%')
              and bk.created_at < p_now - interval '1 day'));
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
           'demo-sample-' || pg_catalog.to_char(c.local_date, 'YYYY-MM-DD') || '-' || c.n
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
    select i.business_id, e.tool, i.agent_client, e.outcome, least(p_now, now()) - e.ago
      from inserted i
      cross join (values ('get_business', 'ok', interval '3 minutes'),
                         ('check_availability', 'ok', interval '2 minutes'),
                         ('book_appointment', 'confirmed', interval '1 minute')) as e(tool, outcome, ago)
     where i.source = 'agent'
    returning 1
  )
  select count(*) into v_added from inserted;

  return jsonb_build_object('ok', true, 'deleted_bookings', v_deleted_bookings, 'deleted_events', v_deleted_events,
                            'added_sample_bookings', v_added);
end;
$$;

revoke all on function private.refresh_demo(timestamptz) from public;
