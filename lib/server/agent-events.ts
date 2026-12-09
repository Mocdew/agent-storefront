import "server-only";
import { database } from "./db";

// One row in public.agent_events per MCP tool call: which tool, which
// assistant, how it ended, and for which business. It feeds the owner's
// per-assistant stats. No customer data goes in.

export interface AgentEvent {
  tool: string;
  /** The business the call was about, by slug; null for searches and unknown slugs. */
  slug: string | null;
  agentClient: string | null;
  outcome: string;
}

export async function logAgentEvent(event: AgentEvent): Promise<void> {
  const db = await database();
  await db.query(
    `insert into public.agent_events (business_id, tool, agent_client, outcome)
     values ((select b.id from public.businesses b where b.slug = $1), $2, $3, $4)`,
    [event.slug, event.tool.slice(0, 64), event.agentClient?.slice(0, 100) ?? null, event.outcome.slice(0, 64)],
  );
}
