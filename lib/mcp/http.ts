import { PRODUCT_NAME } from "@/lib/product";
import { waitText, type Verdict } from "@/lib/rate-limit";

// HTTP around the MCP handler: the AGENT_API_ENABLED switch, the per-address
// rate limit (lib/rate-limit.ts) and CORS.
//
// AGENT_API_ENABLED (PLAN.md section 8) must be "true" for /api/mcp to serve;
// anything else, or unset, turns it off. Off by default on purpose: an
// environment only serves assistants once someone sets it there, e.g.
//   aws amplifygen3 var set AGENT_API_ENABLED true -e preview
// Like every variable it takes effect on the next deployment, so turning the
// endpoint off takes `var set AGENT_API_ENABLED false` and a redeploy.
//
// The endpoint is public and uses no cookies or credentials, so any origin may
// call it from a browser (web-based MCP clients and inspectors).

export function agentApiEnabled(value: string | undefined): boolean {
  return /^(true|1|yes|on)$/i.test(value?.trim() ?? "");
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version, Retry-After",
};

function withHeaders(response: Response, headers: Record<string, string>): Response {
  const merged = new Headers(response.headers);
  for (const [name, value] of Object.entries(headers)) {
    if (!merged.has(name)) merged.set(name, value);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
}

function turnedOff(): Response {
  return Response.json(
    {
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32000,
        message: `${PRODUCT_NAME}'s endpoint for AI assistants is turned off for now. Book on the business's own booking page instead.`,
      },
    },
    { status: 503, headers: { "Retry-After": "3600" } },
  );
}

/**
 * A business endpoint whose address can't be a business's (/api/mcp/b/<slug>
 * with a malformed slug). A well-formed slug is served even when no published
 * business has it: the tools then say so, and no request wakes the database
 * just to check.
 */
export async function noSuchEndpoint(): Promise<Response> {
  return Response.json(
    {
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32000,
        message: `No business has this connector address. Check the link with the business, or add ${PRODUCT_NAME}'s directory connector, /api/mcp.`,
      },
    },
    { status: 404 },
  );
}

/** HTTP 429 before the MCP handler runs: no JSON-RPC id, since the body isn't read. */
function tooManyRequests(retryAfterSec: number): Response {
  return Response.json(
    {
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32000,
        message: `Too many requests from this address. Wait ${waitText(retryAfterSec)}, then try again.`,
      },
    },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } },
  );
}

/**
 * `limit` decides each request before the MCP handler sees it (the client
 * address's request count); a refusal costs no database work.
 */
export function serveAgentApi(
  handler: (request: Request) => Promise<Response>,
  isEnabled: () => boolean,
  limit: (request: Request) => Verdict = () => ({ ok: true }),
): (request: Request) => Promise<Response> {
  return async function agentApi(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...CORS_HEADERS,
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers":
            request.headers.get("access-control-request-headers") ??
            "Content-Type, Accept, Authorization, Mcp-Protocol-Version, Mcp-Session-Id",
          "Access-Control-Max-Age": "86400",
        },
      });
    }
    let response: Response;
    if (!isEnabled()) {
      response = turnedOff();
    } else {
      const verdict = limit(request);
      response = verdict.ok ? await handler(request) : tooManyRequests(verdict.retryAfterSec);
    }
    return withHeaders(response, { ...CORS_HEADERS, "Cache-Control": "no-store" });
  };
}
