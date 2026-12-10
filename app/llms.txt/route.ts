import { buildLlmsTxt } from "@/lib/llms-txt";
import { listPublishedBusinesses } from "@/lib/server/directory";
import { siteUrl } from "@/lib/server/site";

// GET /llms.txt: the site explained for AI assistants and reviewers
// (lib/llms-txt.ts), with the published businesses. The edge keeps it for an
// hour, so crawlers don't wake the database; if the database can't be
// reached, the file still answers, without the list.

const CACHE = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

export async function GET(request: Request) {
  const site = siteUrl() ?? new URL(request.url).origin;
  let businesses: Awaited<ReturnType<typeof listPublishedBusinesses>> = [];
  let cache = CACHE;
  try {
    businesses = await listPublishedBusinesses();
  } catch (error) {
    console.error("llms.txt: couldn't list businesses", error);
    cache = "public, max-age=60, s-maxage=60";
  }
  return new Response(buildLlmsTxt({ site, businesses }), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": cache },
  });
}
