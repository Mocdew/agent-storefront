-- create agent events
--
-- One row per MCP tool call, for the owner's per-assistant stats. No customer
-- data goes here. Server code writes the rows; owners read their own.

create table public.agent_events (
  id           bigint generated always as identity primary key,
  business_id  uuid references public.businesses (id) on delete cascade,
  tool         text not null check (char_length(tool) <= 64),
  agent_client text check (char_length(agent_client) <= 100),
  outcome      text not null check (char_length(outcome) <= 64),
  created_at   timestamptz not null default now()
);

create index agent_events_business_idx on public.agent_events (business_id, created_at);

alter table public.agent_events enable row level security;

create policy "agent_events_select_own" on public.agent_events for select to authenticated
  using (business_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())));

grant select on public.agent_events to authenticated;
