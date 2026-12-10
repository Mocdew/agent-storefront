import { listDemoBusinesses } from "@/lib/server/demo";

// GET /api/demo: the demo businesses, for the tabs on /demo. The edge keeps it
// for five minutes, so visitors don't wake the database for it.

export async function GET() {
  try {
    const businesses = await listDemoBusinesses();
    return Response.json(
      { businesses },
      { headers: { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=3600" } },
    );
  } catch (error) {
    console.error("demo list failed", error);
    return Response.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
