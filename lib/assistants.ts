// How the owner's dashboard names AI assistants and adds up their numbers.
//
// An assistant's name is what it sent: clientInfo as "name/version" from the
// 2026-07-28 request envelope, or the User-Agent for older clients (see
// lib/mcp/server.ts). The dashboard drops the version, so one assistant's
// releases count together.

const VERSION = /\/v?\d+(\.\d+)*([-+][\w.-]*)?$/;
const MAX_LENGTH = 40;

/** "Anthropic/ClaudeAI/1.0.0" → "Anthropic/ClaudeAI"; nothing → "". */
export function assistantKey(agentClient: string | null | undefined): string {
  return (agentClient ?? "").trim().replace(VERSION, "");
}

/** The name to show, shortened if a long User-Agent was all it sent. */
export function assistantLabel(agentClient: string | null | undefined): string {
  const key = assistantKey(agentClient);
  if (!key) return "Unnamed assistant";
  return key.length > MAX_LENGTH ? `${key.slice(0, MAX_LENGTH - 1)}…` : key;
}

/** One row of the assistant_stats view. */
export interface AssistantStatsRow {
  agent_client: string | null;
  calls: number | null;
  availability_checks: number | null;
  bookings: number | null;
  last_seen_at: string | null;
}

export interface AssistantStats {
  /** assistantKey(), for React keys and the full name in a tooltip. */
  key: string;
  label: string;
  calls: number;
  availabilityChecks: number;
  bookings: number;
  lastSeenAt: string | null;
}

/** Merges each assistant's versions; most bookings first, then most calls, then by name. */
export function mergeAssistantStats(rows: readonly AssistantStatsRow[]): AssistantStats[] {
  const merged = new Map<string, AssistantStats>();
  for (const row of rows) {
    const key = assistantKey(row.agent_client);
    const entry = merged.get(key) ?? {
      key,
      label: assistantLabel(key),
      calls: 0,
      availabilityChecks: 0,
      bookings: 0,
      lastSeenAt: null,
    };
    entry.calls += row.calls ?? 0;
    entry.availabilityChecks += row.availability_checks ?? 0;
    entry.bookings += row.bookings ?? 0;
    if (row.last_seen_at && (!entry.lastSeenAt || Date.parse(row.last_seen_at) > Date.parse(entry.lastSeenAt))) {
      entry.lastSeenAt = row.last_seen_at;
    }
    merged.set(key, entry);
  }
  return [...merged.values()].sort(
    (a, b) => b.bookings - a.bookings || b.calls - a.calls || a.label.localeCompare(b.label),
  );
}
