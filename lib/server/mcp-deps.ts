import "server-only";
import { getPublicOrigin } from "mcp-handler";
import type { McpEndpointDeps } from "@/lib/mcp/server";
import { logAgentEvent } from "./agent-events";
import { cancelCustomerBooking, findBookingByCode } from "./customer-bookings";
import { manageUrl } from "./manage-link";
import { limitToolCall } from "./rate-limits";
import { siteUrl } from "./site";
import { createBooking, findBusinesses, getPublicBusiness, getSlots } from "./storefront";

// The real dependencies of the MCP tools: week 1's storefront queries and
// book_slot, the customer-booking queries, the agent_events log and the rate
// limits. Links in results use the site's configured URL, or the request's
// own origin when the environment has none.

export function mcpDeps(request: Request | undefined): McpEndpointDeps {
  const origin = request ? getPublicOrigin(request) : null;
  const base = siteUrl() ?? origin;
  return {
    findBusinesses,
    getBusiness: getPublicBusiness,
    getSlots,
    createBooking,
    findBookingByCode,
    cancelBooking: cancelCustomerBooking,
    bookingPageUrl: (slug) => (base ? `${base}/b/${slug}` : null),
    manageUrl: (bookingId) => manageUrl(bookingId, origin),
    logEvent: logAgentEvent,
    limitToolCall: (tool, agentClient) => limitToolCall(request, tool, agentClient),
    now: () => new Date(),
  };
}
