// What the edge cache does on a deployment (PLAN.md risk 3): does an owner's
// save reach the cached booking page at once, and how long can the slot list
// show a time that was just booked?
//
// Run it against a preview deployment, never production: it signs up one test
// owner, printed as "test user: <email>". Delete it afterwards with
// `aws amplifygen3 backend user delete --env preview --email <email> --yes`.
//
//   AMPLIFY_BACKEND_URL=<deployment's> AMPLIFY_BACKEND_PUBLISHABLE_KEY=<deployment's> \
//   SITE_URL=<preview URL> E2E_PASSWORD="$(openssl rand -base64 18)" node scripts/edge-cache-check.mjs

import { createClientFromEnv } from "@aws-amplifygen3/backend-client-js";
import { DateTime } from "luxon";

const SITE = process.env.SITE_URL?.replace(/\/$/, "");
const PASSWORD = process.env.E2E_PASSWORD;
if (!SITE || !PASSWORD || !process.env.AMPLIFY_BACKEND_URL || !process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY) {
  console.error("Set AMPLIFY_BACKEND_URL, AMPLIFY_BACKEND_PUBLISHABLE_KEY, SITE_URL and E2E_PASSWORD.");
  process.exit(2);
}
const RUN = Date.now().toString(36);
const ZONE = "America/New_York";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function must({ data, error }, what) {
  if (error) throw new Error(`${what}: ${error.code} ${error.message}`);
  return data;
}

async function get(path) {
  const started = Date.now();
  const response = await fetch(`${SITE}${path}`);
  const text = await response.text();
  return {
    status: response.status,
    ms: Date.now() - started,
    text,
    cache: response.headers.get("x-cache") ?? "-",
    age: response.headers.get("age") ?? "-",
    control: response.headers.get("cache-control") ?? "-",
  };
}

const show = (label, r) => console.log(`${label.padEnd(44)} ${r.status}  x-cache: ${r.cache}  age: ${r.age}  ${r.ms} ms  [${r.control}]`);

const owner = createClientFromEnv();
const email = `edge-${RUN}@example.com`;
console.log("test user:", email);
let businessId;

try {
  const up = await owner.auth.signUp.email({ email, password: PASSWORD, name: "Edge check" });
  if (up.error) throw new Error(`sign-up: ${up.error.code}`);
  if (!up.data.session) must(await owner.auth.signIn.email({ email, password: PASSWORD }), "sign-in");
  const token = async () => (await owner.auth.getSession()).data.session?.access_token;
  const revalidate = async () =>
    fetch(`${SITE}/api/owner/revalidate`, {
      method: "POST",
      headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json" },
      body: JSON.stringify({ businessId }),
    }).then((r) => r.status);

  const slug = `edge-${RUN}`;
  const business = must(
    await owner
      .from("businesses")
      .insert({ slug, name: "Edge Check One", category: "other", timezone: ZONE, lead_time_min: 0, slot_step_min: 30, published: true })
      .select()
      .single(),
    "create business",
  );
  businessId = business.id;
  const service = must(
    await owner.from("services").insert({ business_id: business.id, name: "Visit", duration_min: 30 }).select().single(),
    "create service",
  );
  must(
    await owner.rpc("replace_weekly_hours", {
      p_business_id: business.id,
      p_hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" })),
    }),
    "set hours",
  );

  console.log("\nBooking page (ISR, revalidate 3600)");
  const page = `/b/${slug}`;
  show("first visit", await get(page));
  show("second visit", await get(page));
  must(await owner.from("businesses").update({ name: "Edge Check Two" }).eq("id", business.id).select(), "rename");
  console.log(`owner saves a new name; revalidate answers ${await revalidate()}`);
  for (let i = 0; i < 8; i++) {
    const r = await get(page);
    const name = r.text.includes("Edge Check Two") ? "new name" : r.text.includes("Edge Check One") ? "OLD name" : "?";
    show(`visit ${i + 1} after the save: ${name}`, r);
    if (name === "new name" && i > 0) break;
    await sleep(2000);
  }

  console.log("\nSlot list (s-maxage=10)");
  const date = DateTime.now().setZone(ZONE).plus({ days: 1 }).toISODate();
  const slots = `/api/slots/${slug}/${service.id}/${date}`;
  const first = await get(slots);
  show("first request", first);
  show("second request", await get(slots));
  const target = JSON.parse(first.text).slots[10];
  const booked = await fetch(`${SITE}/api/bookings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ slug, serviceId: service.id, start: target.start, name: "Edge", contact: `edge-${RUN}@example.com` }),
  });
  console.log(`booked ${target.start}: ${booked.status}`);
  for (const wait of [0, 4000, 8000]) {
    await sleep(wait ? 4000 : 0);
    const r = await get(slots);
    show(`+${wait / 1000}s: booked time ${JSON.parse(r.text).slots.some((s) => s.start === target.start) ? "STILL offered" : "gone"}`, r);
  }
  await sleep(4000);
  const late = await get(slots);
  show(`+12s: booked time ${JSON.parse(late.text).slots.some((s) => s.start === target.start) ? "STILL offered" : "gone"}`, late);
} finally {
  if (businessId) {
    const { data } = await owner.from("businesses").delete().eq("id", businessId).select("id");
    console.log(data?.length ? "\ntest business deleted" : "\ncleanup: business not deleted");
  }
  console.log(`delete the test user: aws amplifygen3 backend user delete --env preview --email ${email} --yes`);
}
