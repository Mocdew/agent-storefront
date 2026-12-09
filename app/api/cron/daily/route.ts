import { timingSafeEqual } from "node:crypto";
import pg from "pg";
import { createDatabaseConnector } from "@aws-amplifygen3/db-js";

// Daily keep-alive, called by .github/workflows/keep-alive.yml.
// On the free plan, Amplify pauses the whole backend once none of its
// branches has been used for 7 days, and a paused backend serves nothing
// until someone runs `aws amplifygen3 backend resume`. One real query a day
// keeps it from pausing.

const NO_STORE = { "Cache-Control": "no-store" };

function hasValidToken(request: Request, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ ok: false, error: "not configured" }, { status: 503, headers: NO_STORE });
  }
  if (!hasValidToken(request, secret)) {
    return Response.json({ ok: false }, { status: 401, headers: NO_STORE });
  }

  const started = Date.now();
  let client: pg.Client | undefined;
  try {
    client = new pg.Client(await createDatabaseConnector().pgConfig());
    await client.connect();
    await client.query("select 1");
  } catch (error) {
    // Details go to the app's runtime logs only: this response can end up in a public workflow log.
    console.error("keep-alive query failed", error);
    return Response.json({ ok: false, error: "database query failed" }, { status: 502, headers: NO_STORE });
  } finally {
    await client?.end().catch(() => {});
  }

  return Response.json({ ok: true, ms: Date.now() - started }, { headers: NO_STORE });
}
