import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import type { Database } from "@/lib/db.types";
import { SLUG_PATTERN } from "@/lib/text";

// POST /api/owner/revalidate: the dashboard calls this after the owner saves,
// so their public page (/b/<slug>, cached as a static page) is rebuilt on its
// next visit instead of at the hourly refresh.
//
// The caller sends their own JWT. Reading the business through the Data API
// with it lets row level security decide: only the owner gets the row back.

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

  const paths = [`/b/${data.slug}`];
  const previous = parsed.data.previousSlug;
  if (previous && previous !== data.slug) paths.push(`/b/${previous}`);
  for (const path of paths) revalidatePath(path);
  return Response.json({ revalidated: paths }, { headers: NO_STORE });
}
