import { agentApiEnabled, noSuchEndpoint, serveAgentApi } from "@/lib/mcp/http";
import { createAgentMcpHandler } from "@/lib/mcp/server";
import { mcpDeps } from "@/lib/server/mcp-deps";
import { limitMcpRequest } from "@/lib/server/rate-limits";
import { SLUG_PATTERN } from "@/lib/text";

// /api/mcp/b/<slug>: one business's own MCP endpoint, for "Add Maria's
// Barbershop to your assistant". The same five tools as /api/mcp, scoped to
// this business (lib/mcp/scope.ts): an assistant connected here can only see,
// book and cancel at it. Everything that protects /api/mcp applies here too:
// AGENT_API_ENABLED, the same per-address and per-assistant rate limits (the
// counts are shared, so switching endpoints doesn't double them), and every
// tool call logged to agent_events, against this business.

async function handler(request: Request, ctx: RouteContext<"/api/mcp/b/[slug]">): Promise<Response> {
  const { slug } = await ctx.params;
  const serve = SLUG_PATTERN.test(slug) ? createAgentMcpHandler(mcpDeps, { kind: "business", slug }) : noSuchEndpoint;
  return serveAgentApi(serve, () => agentApiEnabled(process.env.AGENT_API_ENABLED), limitMcpRequest)(request);
}

export { handler as GET, handler as POST, handler as DELETE, handler as OPTIONS };
