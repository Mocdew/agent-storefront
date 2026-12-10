import { waitText } from "@/lib/rate-limit";
import { getDemoView } from "@/lib/server/demo";
import { limitDemoView } from "@/lib/server/rate-limits";
import { SLUG_PATTERN } from "@/lib/text";

// GET /api/demo/<slug>: one demo business's owner view (bookings with
// customers shortened to "First L.", and assistant stats), which /demo polls
// every 10 seconds while someone watches. The edge keeps each answer for 5
// seconds, so however many people watch, the database is asked about once
// every 5 seconds per edge location; a booking still shows within about 15.

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request, ctx: RouteContext<"/api/demo/[slug]">) {
  const { slug } = await ctx.params;
  if (!SLUG_PATTERN.test(slug)) return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });

  const verdict = limitDemoView(request);
  if (!verdict.ok) {
    return Response.json(
      { error: "rate_limited", message: `Too many requests. Wait ${waitText(verdict.retryAfterSec)}.` },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(verdict.retryAfterSec) } },
    );
  }

  try {
    const view = await getDemoView(slug);
    if (!view) return Response.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "public, s-maxage=60" } });
    return Response.json(view, { headers: { "Cache-Control": "public, max-age=0, s-maxage=5" } });
  } catch (error) {
    console.error("demo view failed", error);
    return Response.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });
  }
}
