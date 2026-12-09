-- serialize bookings per business
--
-- Replaces public.book_slot() (20261209101822_create_book_slot_function.sql)
-- with the same rules and one change: it takes a transaction-scoped advisory
-- lock per business before it checks and inserts, so racing bookings for one
-- business run one after another.
--
-- Found by scripts/e2e-booking.mjs: 10 simultaneous book_slot() calls for one
-- slot on 10 connections still made exactly one booking, but one of the nine
-- losers failed with 40P01 deadlock_detected after a second instead of
-- returning slot_taken. Postgres checks an exclusion constraint after inserting
-- the index entry, so two inserters of overlapping rows can wait on each other.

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

  -- A retry of a request that already booked gets the same booking back.
  if v_request_id is not null then
    select * into v_booking from public.bookings bk
     where bk.business_id = v_business.id and bk.request_id = v_request_id;
    if found then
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

  if (select count(*) from public.bookings bk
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
