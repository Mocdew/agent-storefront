import { z } from "zod";
import { isLocalDate } from "@/lib/availability";
import { getSlots } from "@/lib/server/storefront";

// GET /api/slots/<slug>/<service id>/<YYYY-MM-DD>: open start times for one
// service on one local date of the business.
//
// Every parameter is in the path, so the edge cache can't mix up two requests
// whatever it does with query strings. A 10-second edge cache absorbs bursts
// without hiding a new booking for long; book_slot() re-checks every booking.

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(_request: Request, ctx: RouteContext<"/api/slots/[slug]/[serviceId]/[date]">) {
  const { slug, serviceId, date } = await ctx.params;
  if (!z.uuid().safeParse(serviceId).success || !isLocalDate(date)) {
    return Response.json(
      { error: "invalid_input", message: "Use /api/slots/<business slug>/<service id>/<YYYY-MM-DD>." },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const result = await getSlots(slug, serviceId, { from: date, to: date });
    if (!result) {
      return Response.json(
        { error: "not_found", message: "No published business offers that service." },
        { status: 404, headers: NO_STORE },
      );
    }
    return Response.json(
      { date, timezone: result.timezone, slots: result.slots },
      { headers: { "Cache-Control": "public, max-age=0, s-maxage=10" } },
    );
  } catch (error) {
    console.error("slots query failed", error);
    return Response.json(
      { error: "unavailable", message: "Open times could not be loaded. Try again in a moment." },
      { status: 503, headers: NO_STORE },
    );
  }
}
