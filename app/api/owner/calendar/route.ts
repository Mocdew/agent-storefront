import { createClient } from "@aws-amplifygen3/backend-client-js";
import { z } from "zod";
import type { Database } from "@/lib/db.types";
import { calendarFeedsConfigured, changeFeed, feedState } from "@/lib/server/calendar-feed";

// POST /api/owner/calendar: the dashboard's calendar feed link.
//   { businessId, action: "show" }  the current link, if the feed is on
//   { businessId, action: "new" }   turns the feed on with a new link; the old one stops working
//   { businessId, action: "off" }   turns the feed off; the link stops working
//
// The link is signed with a server secret, so only the server can make it.
// The caller sends their own JWT, and reading the business through the Data
// API with it lets row level security decide that they own it (as
// /api/owner/revalidate does); then server code changes the feed columns,
// which owners can't write themselves.

const NO_STORE = { "Cache-Control": "no-store" };

const Body = z.object({
  businessId: z.uuid(),
  action: z.enum(["show", "new", "off"]),
});

export async function POST(request: Request) {
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid_input" }, { status: 400, headers: NO_STORE });
  if (!calendarFeedsConfigured()) {
    return Response.json(
      { error: "not_configured", message: "Calendar links aren't set up on this site yet." },
      { status: 503, headers: NO_STORE },
    );
  }

  const asOwner = createClient<Database>(
    process.env.AMPLIFY_BACKEND_URL!,
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!,
    { webTokenProvider: () => token },
  );
  const { data, error } = await asOwner
    .from("businesses")
    .select("id, calendar_feed_on, calendar_feed_version")
    .eq("id", parsed.data.businessId)
    .maybeSingle();
  if (error) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  if (!data) return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });

  const origin = new URL(request.url).origin;
  const { action, businessId } = parsed.data;
  try {
    const state =
      action === "show" ? feedState(businessId, data, origin) : await changeFeed(businessId, action === "new", origin);
    return Response.json(state, { headers: NO_STORE });
  } catch (failure) {
    console.error("calendar feed change failed", failure);
    return Response.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });
  }
}
