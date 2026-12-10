import { z } from "zod";
import { isLocalDate } from "@/lib/availability";
import { nearbySearch } from "@/lib/nearby-search";
import type { GeocodedPoint } from "@/lib/places";
import { waitText } from "@/lib/rate-limit";
import { placesProvider } from "@/lib/server/places";
import { limitSearch, takePlacesBudget } from "@/lib/server/rate-limits";
import { findBusinesses, getSlots } from "@/lib/server/storefront";

// GET /api/search?q=barber&place=Austin, optional &date=YYYY-MM-DD:
// the customer search (PLAN.md section 15). Agent Storefront businesses with
// their next open times, then other businesses nearby from Amazon Location.
//
// Never cached: the edge cache may ignore query strings (that's why
// /api/slots keeps everything in its path), and a mixed-up cache would show
// one visitor another's search. Rate limited per address, and the map data
// has a daily cap per instance (lib/rate-limit.ts).

const NO_STORE = { "Cache-Control": "no-store" };

const Query = z.object({
  q: z.string({ error: "Say what you're looking for, like “barber”." }).trim().min(2, "Say what you're looking for, like “barber”.").max(60),
  place: z.string({ error: "Say where: a city or postcode." }).trim().min(2, "Say where: a city or postcode.").max(100),
  date: z.string().refine(isLocalDate, "Use a date like 2027-01-09.").optional(),
});

function badRequest(message: string) {
  return Response.json({ error: "invalid_input", message }, { status: 400, headers: NO_STORE });
}

export async function GET(request: Request) {
  const verdict = limitSearch(request);
  if (!verdict.ok) {
    return Response.json(
      {
        error: "rate_limited",
        message: `Too many searches from your connection. Wait ${waitText(verdict.retryAfterSec)}, then try again.`,
      },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(verdict.retryAfterSec) } },
    );
  }

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = Query.safeParse(params);
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Check the search and try again.");
  const { q, place, date } = parsed.data;

  const provider = placesProvider();
  const places = provider && takePlacesBudget() ? provider : null;

  const point: GeocodedPoint | null = places
    ? await places.geocode(place).catch((error: unknown) => {
        console.error("search: geocode failed", error instanceof Error ? error.message : error);
        return null;
      })
    : null;

  try {
    const result = await nearbySearch(
      { query: q, point, place, date: date ?? null },
      { findBusinesses, getSlots, places, now: new Date() },
    );
    return Response.json(result, { headers: NO_STORE });
  } catch (error) {
    console.error("search failed", error instanceof Error ? error.message : error);
    return Response.json(
      { error: "unavailable", message: "Search isn't working right now. Try again in a moment." },
      { status: 503, headers: NO_STORE },
    );
  }
}
