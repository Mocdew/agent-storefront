import { agentApiEnabled, serveAgentApi } from "@/lib/mcp/http";
import { createAgentMcpHandler } from "@/lib/mcp/server";
import { mcpDeps } from "@/lib/server/mcp-deps";

// /api/mcp: the MCP endpoint AI assistants use to find businesses and book
// them (lib/mcp/tools.ts). Stateless Streamable HTTP; POST carries every
// request, GET and DELETE answer 405 as the protocol allows. Serves only while
// AGENT_API_ENABLED is true in the environment (lib/mcp/http.ts).

const handler = serveAgentApi(createAgentMcpHandler(mcpDeps), () => agentApiEnabled(process.env.AGENT_API_ENABLED));

export { handler as GET, handler as POST, handler as DELETE, handler as OPTIONS };
