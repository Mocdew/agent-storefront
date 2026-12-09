// Which assistant made an MCP request, for the owner's per-assistant stats
// (agent_events.agent_client and bookings.agent_client, at most 100
// characters).
//
// Requests in the 2026-07-28 protocol carry the client's name and version in
// their `_meta` envelope, under io.modelcontextprotocol/clientInfo. Older
// clients send them only once, in `initialize`, and this endpoint is stateless,
// so for those the HTTP User-Agent header is the best there is.

export const CLIENT_INFO_KEY = "io.modelcontextprotocol/clientInfo";

function label(value: string): string | null {
  const text = value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 100) : null;
}

/** "claude-ai/1.2.0" from clientInfo, else the User-Agent, else null. */
export function agentClientName(clientInfo: unknown, userAgent: string | null | undefined): string | null {
  if (clientInfo && typeof clientInfo === "object") {
    const { name, version } = clientInfo as { name?: unknown; version?: unknown };
    if (typeof name === "string" && name.trim()) {
      const named = typeof version === "string" && version.trim() ? `${name.trim()}/${version.trim()}` : name;
      const result = label(named);
      if (result) return result;
    }
  }
  return userAgent ? label(userAgent) : null;
}
