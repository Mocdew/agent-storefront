-- create assistant stats
--
-- Per-assistant numbers for the owner's dashboard, over the last 30 days:
-- tool calls that named the business (agent_events) and bookings made
-- through an assistant (bookings.source = 'agent'). An assistant that sent no
-- name is grouped under ''.
--
-- security_invoker, so the caller's policies on both tables decide which rows
-- count: an owner sees only their own businesses' numbers, and anon nothing.

create view public.assistant_stats with (security_invoker = true) as
with calls as (
  select business_id,
         coalesce(agent_client, '') as agent_client,
         count(*) as calls,
         count(*) filter (where tool = 'check_availability') as availability_checks,
         max(created_at) as last_call_at
  from public.agent_events
  where business_id is not null
    and created_at > now() - interval '30 days'
  group by 1, 2
),
booked as (
  select business_id,
         coalesce(agent_client, '') as agent_client,
         count(*) as bookings,
         max(created_at) as last_booking_at
  from public.bookings
  where source = 'agent'
    and created_at > now() - interval '30 days'
  group by 1, 2
)
select business_id,
       agent_client,
       coalesce(calls.calls, 0)::integer as calls,
       coalesce(calls.availability_checks, 0)::integer as availability_checks,
       coalesce(booked.bookings, 0)::integer as bookings,
       greatest(calls.last_call_at, booked.last_booking_at) as last_seen_at
from calls
full join booked using (business_id, agent_client);

grant select on public.assistant_stats to authenticated;
