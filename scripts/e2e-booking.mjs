// End-to-end check of the booking flow, against the local stack or a preview
// deployment: the public page and its JSON-LD, the slots and bookings APIs,
// simultaneous bookings of one slot, row level security, and daylight-saving
// parity between the availability engine and public.book_slot().
//
// Never run it against production: it signs up two test owners.
//
//   AMPLIFY_BACKEND_URL=http://localhost:3001 AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local \
//   SITE_URL=http://localhost:3000 E2E_PASSWORD="$(openssl rand -base64 18)" \
//   RATE_LIMIT_BYPASS_TOKEN=<the environment's token> node scripts/e2e-booking.mjs
//
// It deletes the businesses it creates (their services, hours and bookings go
// with them) and prints each test owner as "test user: <email>". Delete those
// afterwards:
//   local:   aws amplifygen3 local backend user delete --email <email> --yes
//   preview: aws amplifygen3 backend user delete --env preview --email <email> --yes

import { createClientFromEnv } from "@aws-amplifygen3/backend-client-js";
import { DateTime } from "luxon";

const SITE = process.env.SITE_URL?.replace(/\/$/, "");
const PASSWORD = process.env.E2E_PASSWORD;
const BACKEND = process.env.AMPLIFY_BACKEND_URL;
if (!SITE || !PASSWORD || !BACKEND || !process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY) {
  console.error("Set AMPLIFY_BACKEND_URL, AMPLIFY_BACKEND_PUBLISHABLE_KEY, SITE_URL and E2E_PASSWORD.");
  process.exit(2);
}
const LOCAL = ["localhost", "127.0.0.1"].includes(new URL(BACKEND).hostname);
const RUN = Date.now().toString(36);
const ZONE = "America/New_York";
// The run books about 200 times from one address, far past the booking rate
// limit, so it sends the environment's bypass token (never set on production).
const BYPASS = process.env.RATE_LIMIT_BYPASS_TOKEN;
if (!BYPASS) console.warn("RATE_LIMIT_BYPASS_TOKEN is not set: the rate limit will refuse most bookings in this run.");

let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

function must({ data, error }, what) {
  if (error) throw new Error(`${what}: ${error.code} ${error.message}`);
  return data;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function http(method, path, { body, token } = {}) {
  const headers = {};
  if (body) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  if (BYPASS) headers["x-rate-limit-bypass"] = BYPASS;
  const response = await fetch(`${SITE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // HTML or empty
  }
  return { status: response.status, headers: response.headers, text, json };
}

const owners = [];

async function signUp(tag) {
  const client = createClientFromEnv(); // in Node each client is its own session
  const email = `e2e-${tag}-${RUN}@example.com`;
  owners.push(email);
  console.log("test user:", email);
  const up = await client.auth.signUp.email({ email, password: PASSWORD, name: `E2E ${tag}` });
  if (up.error) throw new Error(`sign-up ${email}: ${up.error.code} ${up.error.message}`);
  if (!up.data.session) {
    const signIn = await client.auth.signIn.email({ email, password: PASSWORD });
    if (signIn.error) throw new Error(`sign-in ${email}: ${signIn.error.code} ${signIn.error.message}`);
  }
  return client;
}

async function accessToken(client) {
  const { data } = await client.auth.getSession();
  return data.session?.access_token;
}

/** Runs `task` over `items`, at most `limit` at a time. */
async function inBatches(items, limit, task) {
  const results = [];
  for (let i = 0; i < items.length; i += limit) {
    results.push(...(await Promise.all(items.slice(i, i + limit).map(task))));
  }
  return results;
}

/** The next local dates in ZONE whose day is 23 hours (spring) or 25 hours (fall) long. */
function nextTransitions() {
  const found = {};
  let day = DateTime.now().setZone(ZONE).startOf("day").plus({ days: 2 });
  for (let i = 0; i < 366 && !(found.spring && found.fall); i++, day = day.plus({ days: 1 })) {
    const hours = day.plus({ days: 1 }).startOf("day").diff(day, "hours").hours;
    if (hours === 23) found.spring ??= day.toISODate();
    if (hours === 25) found.fall ??= day.toISODate();
  }
  return found;
}

const businesses = [];
let A;
let B;

try {
  A = await signUp("a");
  B = await signUp("b");

  // ---- Set up a business the way the dashboard does: Data API, owner's JWT, RLS.
  const slug = `e2e-${RUN}`;
  const business = must(
    await A.from("businesses")
      .insert({
        slug,
        name: "E2E Barbers",
        category: "barbershop",
        timezone: ZONE,
        lead_time_min: 0,
        horizon_days: 365,
        slot_step_min: 30,
      })
      .select()
      .single(),
    "create business",
  );
  businesses.push(business.id);
  const service = must(
    await A.from("services")
      .insert({ business_id: business.id, name: "Haircut", duration_min: 30, price_cents: 2500, currency: "USD" })
      .select()
      .single(),
    "create service",
  );
  const allWeek = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
  must(await A.rpc("replace_weekly_hours", { p_business_id: business.id, p_hours: allWeek }), "set hours");

  // ---- The public page: hidden until published, then rebuilt on demand.
  const hidden = await http("GET", `/b/${slug}`);
  check("an unpublished business has no public page", hidden.status === 404, `status ${hidden.status}`);

  must(await A.from("businesses").update({ published: true }).eq("id", business.id).select().single(), "publish");
  const noToken = await http("POST", "/api/owner/revalidate", { body: { businessId: business.id } });
  check("revalidation without a token is refused", noToken.status === 401, `status ${noToken.status}`);
  const otherOwner = await http("POST", "/api/owner/revalidate", {
    body: { businessId: business.id },
    token: await accessToken(B),
  });
  check("another owner can't revalidate the page", otherOwner.status === 404, `status ${otherOwner.status}`);
  const revalidated = await http("POST", "/api/owner/revalidate", {
    body: { businessId: business.id },
    token: await accessToken(A),
  });
  check("the owner revalidates the page", revalidated.status === 200, `status ${revalidated.status}`);

  const page = await http("GET", `/b/${slug}`);
  check("the published page is served", page.status === 200, `status ${page.status}`);
  const ldText = page.text.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)?.[1];
  const ld = ldText ? JSON.parse(ldText) : null;
  check(
    "the page carries schema.org JSON-LD",
    ld?.["@type"] === "HairSalon" &&
      ld?.name === "E2E Barbers" &&
      ld?.hasOfferCatalog?.itemListElement?.[0]?.itemOffered?.name === "Haircut" &&
      ld?.potentialAction?.["@type"] === "ReserveAction" &&
      ld?.openingHoursSpecification?.length === 7,
    ld ? `@type ${ld["@type"]}` : "no JSON-LD found",
  );

  // ---- Open times.
  const date = DateTime.now().setZone(ZONE).plus({ days: 1 }).toISODate();
  const slotsPath = `/api/slots/${slug}/${service.id}/${date}`;
  const open = await http("GET", slotsPath);
  const slots = open.json?.slots ?? [];
  check(`open times for ${date}`, open.status === 200 && slots.length >= 46, `${slots.length} slots`);
  check(
    "open times may sit in the edge cache for 10 seconds",
    /s-maxage=10/.test(open.headers.get("cache-control") ?? ""),
    open.headers.get("cache-control") ?? "no cache-control",
  );
  const unknown = await http("GET", `/api/slots/no-such-business-${RUN}/${service.id}/${date}`);
  check("open times for an unknown business: 404, not cached", unknown.status === 404 && unknown.headers.get("cache-control") === "no-store");

  // ---- 10 simultaneous bookings of one slot through the booking API.
  await http("POST", "/api/bookings", { body: {} }); // compile the route first on a dev server
  const target = slots[20];
  const racer = (i) => ({
    slug,
    serviceId: service.id,
    start: target.start,
    name: `Racer ${i}`,
    contact: `racer-${i}-${RUN}@example.com`,
    requestId: `race-${RUN}-${i}`,
  });
  const attempts = await Promise.all(Array.from({ length: 10 }, (_, i) => http("POST", "/api/bookings", { body: racer(i) })));
  const won = attempts.filter((attempt) => attempt.status === 201);
  const lost = attempts.filter((attempt) => attempt.status === 409 && attempt.json?.error === "slot_taken");
  check(
    "10 simultaneous bookings of one slot: exactly 1 succeeds, 9 get slot_taken",
    won.length === 1 && lost.length === 9,
    attempts.map((attempt) => attempt.status).join(" "),
  );
  check(
    "each refused booking offers other open times",
    lost.every(
      (attempt) =>
        attempt.json.alternatives?.length > 0 && !attempt.json.alternatives.some((slot) => slot.start === target.start),
    ),
  );
  const winner = won[0]?.json?.booking;
  check(
    "the booking has a confirmation code and the business's local time",
    /^[2-9A-HJ-NP-Z]{8}$/.test(winner?.confirmationCode ?? "") && winner?.start === target.start,
    `${winner?.confirmationCode} ${winner?.start}`,
  );
  const winnerIndex = attempts.findIndex((attempt) => attempt.status === 201);
  const replay = await http("POST", "/api/bookings", { body: racer(winnerIndex) });
  check(
    "a retried request returns the same booking instead of a second one",
    replay.status === 200 && replay.json?.replayed === true && replay.json?.booking?.id === winner?.id,
    `status ${replay.status}`,
  );

  const live = must(
    await A.from("bookings").select("id, status").eq("business_id", business.id).in("status", ["pending", "confirmed"]),
    "owner reads bookings",
  );
  check("the owner sees exactly one booking", live.length === 1 && live[0].id === winner?.id, `${live.length} live`);

  if (!LOCAL) await sleep(11_000); // let the 10-second edge cache of the slot list expire
  const after = await http("GET", slotsPath);
  check("the booked time is no longer offered", after.status === 200 && !after.json.slots.some((slot) => slot.start === target.start));

  // ---- The same race straight at the database: 10 connections, one slot.
  if (LOCAL) {
    const { createDatabaseConnector } = await import("@aws-amplifygen3/db-js");
    const { default: pg } = await import("pg");
    const config = await createDatabaseConnector().pgConfig();
    const connections = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const connection = new pg.Client(config);
        await connection.connect();
        return connection;
      }),
    );
    try {
      const dbTarget = slots[30];
      const outcomes = await Promise.all(
        connections.map((connection, i) =>
          connection
            .query("select public.book_slot($1, $2, $3, $4, $5) as result", [
              slug,
              service.id,
              dbTarget.start,
              `Db racer ${i}`,
              `db-racer-${i}-${RUN}@example.com`,
            ])
            .then(({ rows }) => rows[0].result),
        ),
      );
      check(
        "10 simultaneous book_slot() calls on 10 connections: exactly 1 succeeds",
        outcomes.filter((outcome) => outcome.ok).length === 1 &&
          outcomes.filter((outcome) => outcome.error === "slot_taken").length === 9,
        outcomes.map((outcome) => (outcome.ok ? "ok" : outcome.error)).join(" "),
      );
    } finally {
      await Promise.all(connections.map((connection) => connection.end()));
    }
  }

  // ---- The rules book_slot() enforces, through the API.
  const book = (start, tag, extra = {}) =>
    http("POST", "/api/bookings", {
      body: { slug, serviceId: service.id, start, name: `Rule ${tag}`, contact: `rule-${tag}-${RUN}@example.com`, ...extra },
    });
  const offGrid = await book(DateTime.fromISO(slots[10].start).plus({ minutes: 7 }).toISO(), "grid");
  check("a start time off the slot grid is refused", offGrid.status === 422 && offGrid.json?.error === "outside_hours", `${offGrid.status} ${offGrid.json?.error}`);
  const past = await book(DateTime.now().setZone(ZONE).minus({ days: 1 }).startOf("day").plus({ hours: 10 }).toISO(), "past");
  check("a time in the past is refused", past.status === 422 && past.json?.error === "too_soon", `${past.status} ${past.json?.error}`);
  const far = await book(DateTime.now().setZone(ZONE).plus({ days: 400 }).startOf("day").plus({ hours: 10 }).toISO(), "far");
  check("a time past the booking horizon is refused", far.status === 422 && far.json?.error === "too_far", `${far.status} ${far.json?.error}`);
  const malformed = await http("POST", "/api/bookings", { body: { slug, serviceId: "not-a-uuid", start: "tomorrow" } });
  check("a malformed request is refused", malformed.status === 400 && malformed.json?.error === "invalid_input");
  const statuses = [];
  for (const [i, slot] of [slots[36], slots[38], slots[40], slots[42]].entries()) {
    const attempt = await book(slot.start, `limit-${i}`, { contact: `same-contact-${RUN}@example.com` });
    statuses.push(attempt.status);
  }
  check("one contact can make 3 bookings a day here, not 4", statuses.join(" ") === "201 201 201 429", statuses.join(" "));

  // ---- Row level security: another owner and the anonymous key see nothing.
  const theirBusiness = await B.from("businesses").select("id").eq("id", business.id);
  const theirServices = await B.from("services").select("id").eq("business_id", business.id);
  const theirBookings = await B.from("bookings").select("id").eq("business_id", business.id);
  check(
    "another owner reads none of the business's rows",
    theirBusiness.data?.length === 0 && theirServices.data?.length === 0 && theirBookings.data?.length === 0,
  );
  const hijack = await B.from("businesses").update({ name: "Hijacked" }).eq("id", business.id).select();
  check("another owner can't update the business", !hijack.error && hijack.data.length === 0);
  const cancel = await B.from("bookings").update({ status: "cancelled" }).eq("business_id", business.id).select();
  check("another owner can't cancel its bookings", !cancel.error && cancel.data.length === 0);
  const plant = await B.from("services").insert({ business_id: business.id, name: "Planted", duration_min: 30 }).select();
  check("another owner can't add a service to it", plant.error?.code === "WRITE_CONFLICT", plant.error?.code ?? "inserted");
  const wipe = await B.rpc("replace_weekly_hours", { p_business_id: business.id, p_hours: [] });
  check("another owner can't replace its hours", Boolean(wipe.error), wipe.error?.code ?? "replaced");
  const direct = await B.rpc("book_slot", {
    p_slug: slug,
    p_service_id: service.id,
    p_starts_at: slots[44].start,
    p_customer_name: "Direct",
    p_customer_contact: `direct-${RUN}@example.com`,
  });
  check("a signed-in user can't call book_slot() directly", direct.error?.code === "42501", direct.error?.code ?? "booked");
  const anon = createClientFromEnv();
  const anonBookings = await anon.from("bookings").select("id").limit(1);
  const anonBusinesses = await anon.from("businesses").select("id").limit(1);
  check(
    "the anonymous key reads no table",
    anonBookings.error?.code === "42501" && anonBusinesses.error?.code === "42501",
    `${anonBookings.error?.code} ${anonBusinesses.error?.code}`,
  );
  const ownBusiness = await A.from("businesses").select("name").eq("id", business.id).single();
  check("the owner's business is unchanged", ownBusiness.data?.name === "E2E Barbers");

  // ---- Daylight saving: book_slot() accepts exactly the times the engine offers.
  if (process.env.E2E_DST !== "0") {
    const { spring, fall } = nextTransitions();
    const dstSlug = `e2e-dst-${RUN}`;
    const dst = must(
      await A.from("businesses")
        .insert({
          slug: dstSlug,
          name: "E2E Night Owls",
          category: "other",
          timezone: ZONE,
          lead_time_min: 0,
          horizon_days: 365,
          slot_step_min: 30,
          published: true,
        })
        .select()
        .single(),
      "create DST business",
    );
    businesses.push(dst.id);
    const dstService = must(
      await A.from("services").insert({ business_id: dst.id, name: "Half hour", duration_min: 30 }).select().single(),
      "create DST service",
    );
    // Open 01:00 to 04:00 on both changeover days, across the hour that is skipped or repeated.
    const weekdays = [...new Set([spring, fall].map((day) => DateTime.fromISO(day).weekday % 7))];
    must(
      await A.rpc("replace_weekly_hours", {
        p_business_id: dst.id,
        p_hours: weekdays.map((weekday) => ({ weekday, opens: "01:00", closes: "04:00" })),
      }),
      "set DST hours",
    );

    for (const [day, expected] of [
      [spring, 4], // 01:00, 01:30 standard time; 02:00-02:59 doesn't exist; 03:00, 03:30 daylight time
      [fall, 8], //   01:00, 01:30 daylight time, again in standard time, then 02:00 to 03:30
    ]) {
      const offered = (await http("GET", `/api/slots/${dstSlug}/${dstService.id}/${day}`)).json?.slots ?? [];
      check(`engine offers ${expected} slots on ${day}`, offered.length === expected, offered.map((slot) => slot.start).join(", "));
      const offeredAt = new Set(offered.map((slot) => Date.parse(slot.start)));
      const start = DateTime.fromISO(day, { zone: ZONE }).startOf("day");
      const probes = Array.from({ length: 24 * 4 }, (_, i) => start.plus({ minutes: 15 * i }).toUTC().toISO());
      const results = await inBatches(probes, 8, async (probe, i) => {
        const attempt = await http("POST", "/api/bookings", {
          body: { slug: dstSlug, serviceId: dstService.id, start: probe, name: "Probe", contact: `probe-${day}-${i}-${RUN}@example.com` },
        });
        return { probe, accepted: attempt.status === 201, error: attempt.json?.error };
      });
      const mismatches = results.filter((result) => result.accepted !== offeredAt.has(Date.parse(result.probe)));
      const unexpected = results.filter((result) => !result.accepted && result.error !== "outside_hours");
      check(
        `book_slot() accepts exactly the engine's slots on ${day} (96 probes)`,
        mismatches.length === 0 && unexpected.length === 0,
        [...mismatches, ...unexpected].map((m) => `${m.probe}:${m.accepted ? "accepted" : m.error}`).join(", "),
      );
    }
  }
} catch (error) {
  failures++;
  console.error("ERROR", error);
} finally {
  for (const id of A ? businesses : []) {
    const { data, error } = await A.from("businesses").delete().eq("id", id).select("id");
    if (error || data?.length !== 1) console.error(`cleanup: business ${id} not deleted`, error?.code ?? "");
  }
  if (owners.length) {
    console.log(`\nDelete the test users (${owners.join(", ")}) with:`);
    for (const email of owners) {
      console.log(
        LOCAL
          ? `  aws amplifygen3 local backend user delete --email ${email} --yes`
          : `  aws amplifygen3 backend user delete --env preview --email ${email} --yes`,
      );
    }
  }
}

console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
process.exitCode = failures ? 1 : 0;
