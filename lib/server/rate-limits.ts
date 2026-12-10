import "server-only";
import {
  bookingChecks,
  bypassMatches,
  calendarChecks,
  cancelChecks,
  demoChecks,
  clientAddress,
  placesBudgetChecks,
  searchChecks,
  mcpRequestChecks,
  RateLimiter,
  toolCallChecks,
  type AddressSource,
  type Check,
  type Verdict,
} from "@/lib/rate-limit";

// The rate limiter of this server instance, and the checks each endpoint
// makes (lib/rate-limit.ts explains the design). Counts are per instance and
// in memory, so a refused request costs no database work.
//
// RATE_LIMIT_BYPASS_TOKEN (a secret, 32+ characters) lets the end-to-end
// scripts skip the limits by sending it in the x-rate-limit-bypass header.
// Set it locally (.env.local) and on preview only, never on production:
//   openssl rand -hex 32 | aws amplifygen3 var set RATE_LIMIT_BYPASS_TOKEN --secret -e preview

export const BYPASS_HEADER = "x-rate-limit-bypass";

const limiter = new RateLimiter();

export interface Client {
  /** The client's address (IPv6 by its /64), or "unknown". */
  address: string;
  /** The request carries the bypass token. */
  bypass: boolean;
}

let described = false;

/**
 * Once per instance, which header the client address came from, without the
 * address itself: the runtime log then shows how the hosting forwards it.
 */
function describeOnce(headers: Headers, source: AddressSource): void {
  if (described) return;
  described = true;
  const forwarded = headers.get("x-forwarded-for")?.split(",").length ?? 0;
  console.info(
    `rate limits: client address from ${source}; x-forwarded-for has ${forwarded} entr${forwarded === 1 ? "y" : "ies"}; ` +
      `cloudfront-viewer-address ${headers.has("cloudfront-viewer-address") ? "present" : "absent"}`,
  );
}

export function clientOf(request: Request): Client {
  const { address, source } = clientAddress(request.headers);
  describeOnce(request.headers, source);
  return {
    address: address ?? "unknown",
    bypass: bypassMatches(request.headers.get(BYPASS_HEADER), process.env.RATE_LIMIT_BYPASS_TOKEN),
  };
}

const lastWarned = new Map<string, number>();

/** At most one log line per limit a minute, and never the client's address. */
function warn(verdict: Extract<Verdict, { ok: false }>): void {
  const now = Date.now();
  if ((lastWarned.get(verdict.policy) ?? 0) > now - 60_000) return;
  lastWarned.set(verdict.policy, now);
  console.warn(`rate limit ${verdict.policy}: refusing requests (retry after ${verdict.retryAfterSec} s)`);
}

function limit(client: Client, checks: Check[]): Verdict {
  if (client.bypass) return { ok: true };
  const verdict = limiter.take(checks);
  if (!verdict.ok) warn(verdict);
  return verdict;
}

/** Any request to /api/mcp but a CORS preflight. */
export function limitMcpRequest(request: Request): Verdict {
  if (request.method === "OPTIONS") return { ok: true };
  const client = clientOf(request);
  return limit(client, mcpRequestChecks(client.address));
}

/** One MCP tool call by `assistant` (its clientInfo name, or User-Agent). */
export function limitToolCall(request: Request | undefined, tool: string, assistant: string | null): Verdict {
  const client = request ? clientOf(request) : { address: "unknown", bypass: false };
  return limit(client, toolCallChecks(tool, client.address, assistant));
}

/** A booking from the booking page's form. */
export function limitBooking(request: Request): Verdict {
  const client = clientOf(request);
  return limit(client, bookingChecks(client.address));
}

/** A cancellation from a manage page. */
export function limitCancel(request: Request): Verdict {
  const client = clientOf(request);
  return limit(client, cancelChecks(client.address));
}

/** A fetch of one calendar feed, after its link was checked. */
export function limitCalendarFeed(request: Request, businessId: string): Verdict {
  return limit(clientOf(request), calendarChecks(businessId));
}

export function limitDemoView(request: Request): Verdict {
  const client = clientOf(request);
  return limit(client, demoChecks(client.address));
}

/** A customer search. */
export function limitSearch(request: Request): Verdict {
  const client = clientOf(request);
  return limit(client, searchChecks(client.address));
}

/** Whether this search may use the map data today (the instance's daily cap). The bypass token doesn't skip it. */
export function takePlacesBudget(): boolean {
  const verdict = limiter.take(placesBudgetChecks());
  if (!verdict.ok) warn(verdict);
  return verdict.ok;
}
