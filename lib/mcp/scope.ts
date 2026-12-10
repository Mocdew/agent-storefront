// Which businesses an MCP endpoint serves.
//
// /api/mcp is the directory: assistants search every published business and
// book any of them. /api/mcp/b/<slug> serves one business, so an owner can
// hand out "Add Maria's Barbershop to your assistant": the same five tools,
// but they only ever see, book and cancel at that business, and `slug` can be
// left out. Both endpoints share the tools, the AGENT_API_ENABLED switch, the
// rate limits and the agent_events log.
//
// No server-only imports: the dashboard's kit and the booking page build the
// endpoints' links with these helpers too.

export type Scope = { kind: "directory" } | { kind: "business"; slug: string };

export const DIRECTORY: Scope = { kind: "directory" };

export const DIRECTORY_MCP_PATH = "/api/mcp";

/** The path of one business's own MCP endpoint, e.g. "/api/mcp/b/marias-barbershop". */
export function businessMcpPath(slug: string): string {
  return `${DIRECTORY_MCP_PATH}/b/${slug}`;
}
