import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import type { Database } from "@/lib/db.types";
import { addressText } from "@/lib/nearby";
import { database } from "@/lib/server/db";
import { placesProvider } from "@/lib/server/places";
import { SLUG_PATTERN } from "@/lib/text";

// POST /api/owner/revalidate: the dashboard calls this after the owner saves,
// so their public page (/b/<slug>, cached as a static page) is rebuilt on its
// next visit instead of at the hourly refresh.
//
// The caller sends their own JWT. Reading the business through the Data API
// with it lets row level security decide: only the owner gets the row back.
//
// It also puts the business on the map for the customer search (PLAN.md
// section 15): when the address changed since it was last geocoded, it's
// geocoded again and lat/lng saved. That runs before the page is rebuilt,
// since the page's JSON-LD carries the coordinates.

const NO_STORE = { "Cache-Control": "no-store" };

const Body = z.object({
  businessId: z.uuid(),
  // The slug before an edit that changed it, so the old page stops being served.
  previousSlug: z.string().regex(SLUG_PATTERN).optional(),
});

export async function POST(request: Request) {
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "invalid_input" }, { status: 400, headers: NO_STORE });
  }

  const asOwner = createClient<Database>(
    process.env.AMPLIFY_BACKEND_URL!,
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!,
    { webTokenProvider: () => token },
  );
  const { data, error } = await asOwner
    .from("businesses")
    .select("slug")
    .eq("id", parsed.data.businessId)
    .maybeSingle();
  if (error) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!data) {
    return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  }

  await updateMapLocation(parsed.data.businessId);

  const paths = [`/b/${data.slug}`];
  const previous = parsed.data.previousSlug;
  if (previous && previous !== data.slug) paths.push(`/b/${previous}`);
  for (const path of paths) revalidatePath(path);
  return Response.json({ revalidated: paths }, { headers: NO_STORE });
}

/**
 * Geocodes the business's address when it changed since the last time. Never
 * throws: a failure leaves the coordinates as they were, and the next save
 * tries again.
 */
async function updateMapLocation(businessId: string): Promise<void> {
  const places = placesProvider();
  if (!places) return;
  try {
    const db = await database();
    const { rows } = await db.query<{
      address: string | null;
      city: string | null;
      region: string | null;
      postal_code: string | null;
      country: string | null;
      geocoded_address: string | null;
    }>(
      `select address, city, region, postal_code, country, geocoded_address
         from public.businesses where id = $1`,
      [businessId],
    );
    const row = rows[0];
    if (!row) return;
    const text = addressText(row);
    if (text === row.geocoded_address) return;

    if (!text) {
      // The owner removed the address: drop the coordinates geocoded from it.
      await db.query(
        `update public.businesses set lat = null, lng = null, geocoded_address = null
          where id = $1 and geocoded_address is not null`,
        [businessId],
      );
      return;
    }
    // Stored, so the "Storage" intended use (lib/server/places.ts).
    const point = await places.geocode(text, { store: true });
    await db.query(
      `update public.businesses set lat = $2, lng = $3, geocoded_address = $4 where id = $1`,
      [businessId, point?.lat ?? null, point?.lng ?? null, text],
    );
  } catch (error) {
    console.error("geocoding the business address failed", error instanceof Error ? error.message : error);
  }
}
