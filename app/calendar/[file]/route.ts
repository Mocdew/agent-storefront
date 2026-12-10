import { waitText } from "@/lib/rate-limit";
import { feedRefFromToken, renderFeed } from "@/lib/server/calendar-feed";
import { limitCalendarFeed } from "@/lib/server/rate-limits";

// GET /calendar/<token>.ics: the owner's bookings as an iCalendar feed, for
// Google or Apple Calendar to subscribe to (lib/server/calendar-feed.ts).
//
// A made-up or changed token is refused by its signature, before the rate
// limit and the database. The feed holds customers' names and contacts, so
// nothing caches it: a replaced or turned-off link stops at once.

const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };

function notFound(): Response {
  return new Response("This calendar link doesn't work. The owner may have replaced it or turned it off.\n", {
    status: 404,
    headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function GET(request: Request, ctx: RouteContext<"/calendar/[file]">) {
  const { file } = await ctx.params;
  const token = /^(.+)\.ics$/.exec(file)?.[1];
  const ref = token ? feedRefFromToken(token) : null;
  if (!ref) return notFound();

  const verdict = limitCalendarFeed(request, ref.businessId);
  if (!verdict.ok) {
    return new Response(`Too many requests for this calendar. Wait ${waitText(verdict.retryAfterSec)}, then try again.\n`, {
      status: 429,
      headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8", "Retry-After": String(verdict.retryAfterSec) },
    });
  }

  try {
    const body = await renderFeed(ref);
    if (body === null) return notFound();
    return new Response(body, {
      headers: {
        ...PRIVATE,
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="bookings.ics"',
      },
    });
  } catch (error) {
    console.error("calendar feed failed", error);
    return new Response("The calendar couldn't be loaded just now. Your calendar app will try again.\n", {
      status: 503,
      headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8", "Retry-After": "300" },
    });
  }
}
