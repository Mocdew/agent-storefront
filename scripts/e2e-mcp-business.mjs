// End-to-end check of a business's own MCP endpoint, /api/mcp/b/<slug>,
// against the local stack or a preview deployment: an assistant connected to
// one business's endpoint sees, books and cancels only that business, and the
// business's booking page, JSON-LD and llms.txt point to that endpoint.
//
// Never run it against production: it signs up a test owner and books.
//
//   AMPLIFY_BACKEND_URL=http://localhost:3001 AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local \
//   SITE_URL=http://localhost:3000 E2E_PASSWORD="$(openssl rand -base64 18)" \
//   RATE_LIMIT_BYPASS_TOKEN=<the environment's token> node scripts/e2e-mcp-business.mjs
//
// The site must have AGENT_API_ENABLED=true. The script deletes the two
// businesses it creates (their services, hours, bookings and agent events go
// with them) and prints the test owner as "test user: <email>". Delete that
// user afterwards:
//   local:   aws amplifygen3 local backend user delete --email <email> --yes
//   preview: aws amplifygen3 backend user delete --env preview --email <email> --yes
// One check calls the endpoint of a business that doesn't exist, which logs an
// agent_events row tied to no business. Delete it with:
//   delete from public.agent_events where agent_client = 'e2e-mcp-business/1.0.0' and business_id is null;
// (local: aws amplifygen3 local db query "<sql>"; preview: aws amplifygen3 db query --env preview "<sql>")

import { createClientFromEnv } from "@aws-amplifygen3/backend-client-js";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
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
const ZONE = "America/Chicago";
const ASSISTANT = { name: "e2e-mcp-business", version: "1.0.0" };
const ASSISTANT_LABEL = `${ASSISTANT.name}/${ASSISTANT.version}`;
const BYPASS = process.env.RATE_LIMIT_BYPASS_TOKEN;
const BYPASS_HEADERS = BYPASS ? { "x-rate-limit-bypass": BYPASS } : {};
if (!BYPASS) console.warn("RATE_LIMIT_BYPASS_TOKEN is not set: the rate limit may refuse some calls in this run.");

let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

function must({ data, error }, what) {
  if (error) throw new Error(`${what}: ${error.code} ${error.message}`);
  return data;
}

async function http(method, path, { body, headers = {} } = {}) {
  const response = await fetch(`${SITE}${path}`, {
    method,
    headers: { ...BYPASS_HEADERS, ...(body ? { "content-type": "application/json" } : {}), ...headers },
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

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  return {
    isError: result.isError === true,
    data: result.structuredContent ?? {},
    text: (result.content ?? []).map((block) => block.text ?? "").join("\n"),
  };
}

async function connect(path) {
  const client = new Client(ASSISTANT, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${SITE}${path}`), { requestInit: { headers: BYPASS_HEADERS } }));
  clients.push(client);
  return client;
}

const clients = [];
let owner;
let ownerEmail;
const businessIds = [];

async function createBusiness({ slug, name, category, description, service }) {
  const business = must(
    await owner
      .from("businesses")
      .insert({
        slug,
        name,
        category,
        description,
        city: `Quillmere ${RUN}`,
        region: "TX",
        country: "US",
        timezone: ZONE,
        lead_time_min: 0,
        horizon_days: 60,
        slot_step_min: 30,
      })
      .select()
      .single(),
    `create ${slug}`,
  );
  businessIds.push(business.id);
  const [created] = must(
    await owner.from("services").insert([{ business_id: business.id, sort_order: 0, currency: "USD", ...service }]).select(),
    `create a service at ${slug}`,
  );
  const allWeek = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
  must(await owner.rpc("replace_weekly_hours", { p_business_id: business.id, p_hours: allWeek }), `hours at ${slug}`);
  must(await owner.from("businesses").update({ published: true }).eq("id", business.id).select().single(), `publish ${slug}`);
  return { ...business, service: created };
}

try {
  owner = createClientFromEnv();
  ownerEmail = `e2e-mcp-business-${RUN}@example.com`;
  console.log("test user:", ownerEmail);
  const up = await owner.auth.signUp.email({ email: ownerEmail, password: PASSWORD, name: "E2E business endpoint" });
  if (up.error) throw new Error(`sign-up: ${up.error.code} ${up.error.message}`);
  if (!up.data.session) {
    const signIn = await owner.auth.signIn.email({ email: ownerEmail, password: PASSWORD });
    if (signIn.error) throw new Error(`sign-in: ${signIn.error.code} ${signIn.error.message}`);
  }

  // Two published businesses: the barbershop whose endpoint is under test, and a spa next door.
  const barber = await createBusiness({
    slug: `e2e-own-barber-${RUN}`,
    name: `E2E Own Barber ${RUN}`,
    category: "barbershop",
    description: "A test barbershop for the business endpoint check.",
    service: { name: "Skin fade", description: "Clipper fade.", duration_min: 45, price_cents: 3500, tags: ["fade", "haircut"] },
  });
  const spa = await createBusiness({
    slug: `e2e-own-spa-${RUN}`,
    name: `E2E Own Spa ${RUN}`,
    category: "massage",
    description: "A test spa for the business endpoint check.",
    service: { name: "Deep tissue massage", duration_min: 60, price_cents: 9000, tags: ["massage"] },
  });
  const own = `/api/mcp/b/${barber.slug}`;

  // ---- What an assistant sees on the barbershop's own endpoint.
  const assistant = await connect(own);
  const server = assistant.getServerVersion();
  check("the endpoint names the business's slug", server?.name?.endsWith(barber.slug) === true, `${server?.name} "${server?.title}"`);
  check(
    "its instructions say it books one business and slug can be left out",
    (assistant.getInstructions() ?? "").includes(`slug "${barber.slug}"`) && (assistant.getInstructions() ?? "").includes("leave slug out"),
  );
  const { tools } = await assistant.listTools();
  const required = (name) => tools.find((tool) => tool.name === name)?.inputSchema.required ?? [];
  check(
    "it has the same five tools as /api/mcp",
    JSON.stringify(tools.map((tool) => tool.name).sort()) ===
      JSON.stringify(["book_appointment", "cancel_appointment", "check_availability", "find_businesses", "get_business"]),
  );
  check(
    "slug is optional on get_business, check_availability and book_appointment",
    ["get_business", "check_availability", "book_appointment"].every((name) => !required(name).includes("slug")) &&
      required("book_appointment").includes("customer_contact"),
  );

  const everyone = await call(assistant, "find_businesses", {});
  check(
    "find_businesses with no filters lists only this business",
    !everyone.isError && everyone.data.count === 1 && everyone.data.results[0].slug === barber.slug,
    `${everyone.data.count} result(s)`,
  );
  const fade = await call(assistant, "find_businesses", { query: "skin fade", city: `Quillmere ${RUN}` });
  check("find_businesses finds it by service", fade.data.results?.[0]?.slug === barber.slug, fade.text.split("\n")[0]);
  const massage = await call(assistant, "find_businesses", { query: "deep tissue massage", city: `Quillmere ${RUN}` });
  check(
    "find_businesses doesn't find the spa next door",
    !massage.isError && massage.data.count === 0 && massage.text.includes("the one business this connector books"),
    massage.text,
  );

  const details = await call(assistant, "get_business", {});
  check("get_business without a slug gives this business", !details.isError && details.data.slug === barber.slug);
  const elsewhere = await call(assistant, "get_business", { slug: spa.slug });
  check(
    "asking about the spa is refused",
    elsewhere.isError && elsewhere.data.error === "wrong_business" && !elsewhere.text.includes(spa.name),
    elsewhere.text,
  );
  const spaSlots = await call(assistant, "check_availability", { slug: spa.slug, service_id: spa.service.id, date: DateTime.now().setZone(ZONE).plus({ days: 1 }).toISODate() });
  check("checking the spa's times is refused", spaSlots.isError && spaSlots.data.error === "wrong_business");
  const crossed = await call(assistant, "check_availability", { service_id: spa.service.id, date: DateTime.now().setZone(ZONE).plus({ days: 1 }).toISODate() });
  check("the spa's service_id isn't one of this business's", crossed.isError && crossed.data.error === "service_not_found", crossed.data.error);

  // ---- Check and book without a slug.
  const tomorrow = DateTime.now().setZone(ZONE).plus({ days: 1 }).toISODate();
  const open = await call(assistant, "check_availability", { service_id: barber.service.id, date: tomorrow });
  const slots = open.data.slots ?? [];
  check(`check_availability without a slug lists ${tomorrow}'s open times`, !open.isError && slots.length >= 40, `${slots.length} open`);
  const contact = `e2e-own-customer-${RUN}@example.com`;
  const booked = await call(assistant, "book_appointment", {
    service_id: barber.service.id,
    start: slots[6].start,
    customer_name: "E2E Own Customer",
    customer_contact: contact,
    request_id: crypto.randomUUID(),
  });
  check(
    "book_appointment without a slug books this business",
    !booked.isError && booked.data.status === "confirmed" && booked.data.business?.slug === barber.slug,
    booked.text.split("\n")[0],
  );
  const spaBooking = await call(assistant, "book_appointment", {
    slug: spa.slug,
    service_id: spa.service.id,
    start: slots[8].start,
    customer_name: "E2E Own Customer",
    customer_contact: contact,
    request_id: crypto.randomUUID(),
  });
  check("booking the spa through this endpoint is refused", spaBooking.isError && spaBooking.data.error === "wrong_business");
  const barberRows = must(await owner.from("bookings").select("source, agent_client").eq("business_id", barber.id), "read bookings");
  const spaRows = must(await owner.from("bookings").select("id").eq("business_id", spa.id), "read bookings");
  check(
    "exactly one booking was made, at this business, as the assistant's",
    barberRows.length === 1 && spaRows.length === 0 && barberRows[0].source === "agent" && barberRows[0].agent_client === ASSISTANT_LABEL,
    `${barberRows.length} here, ${spaRows.length} at the spa`,
  );

  // ---- Cancelling: a booking at the spa (made through the directory) isn't found here.
  const directory = await connect("/api/mcp");
  const spaOpen = await call(directory, "check_availability", { slug: spa.slug, service_id: spa.service.id, date: tomorrow });
  const spaBooked = await call(directory, "book_appointment", {
    slug: spa.slug,
    service_id: spa.service.id,
    start: spaOpen.data.slots[3].start,
    customer_name: "E2E Spa Customer",
    customer_contact: contact,
    request_id: crypto.randomUUID(),
  });
  check("the directory endpoint still books the spa", !spaBooked.isError && spaBooked.data.status === "confirmed");
  const notHere = await call(assistant, "cancel_appointment", { confirmation_code: spaBooked.data.confirmation_code, customer_contact: contact });
  check(
    "the spa's booking can't be cancelled through the barbershop's endpoint",
    notHere.isError && notHere.data.error === "not_found",
    notHere.text,
  );
  const spaStill = must(await owner.from("bookings").select("status").eq("business_id", spa.id), "read spa bookings");
  check("and it stays booked", spaStill.length === 1 && spaStill[0].status === "confirmed", spaStill[0]?.status);
  const ownCancel = await call(assistant, "cancel_appointment", { confirmation_code: booked.data.confirmation_code, customer_contact: contact });
  check("this business's booking cancels through its endpoint", !ownCancel.isError && ownCancel.data.changed === true, ownCancel.text);

  // ---- What agent_events records: every call on the endpoint is the business's.
  const events = must(
    await owner.from("agent_events").select("tool, outcome, business_id, agent_client").in("business_id", [barber.id, spa.id]),
    "read agent events",
  );
  const at = (business, tool, outcome) =>
    events.some((event) => event.business_id === business.id && event.tool === tool && event.outcome === outcome && event.agent_client === ASSISTANT_LABEL);
  const expected = [
    ["find_businesses", "ok"],
    ["find_businesses", "no_results"],
    ["get_business", "ok"],
    ["get_business", "wrong_business"],
    ["check_availability", "wrong_business"],
    ["check_availability", "service_not_found"],
    ["check_availability", "ok"],
    ["book_appointment", "confirmed"],
    ["book_appointment", "wrong_business"],
    ["cancel_appointment", "not_found"],
    ["cancel_appointment", "cancelled"],
  ];
  const missing = expected.filter(([tool, outcome]) => !at(barber, tool, outcome));
  check(
    "agent_events records each call on the endpoint against the business",
    missing.length === 0,
    missing.length ? `missing ${missing.map((entry) => entry.join(":")).join(", ")}` : `${events.length} events`,
  );
  check(
    "the barbershop's endpoint logged nothing against the spa",
    events.filter((event) => event.business_id === spa.id).every((event) => event.tool === "check_availability" || event.tool === "book_appointment") &&
      events.filter((event) => event.business_id === spa.id).length === 2,
    `${events.filter((event) => event.business_id === spa.id).length} spa events (the directory's check and booking)`,
  );

  // ---- Addresses that aren't a business's endpoint.
  const malformed = await http("POST", "/api/mcp/b/Not_A_Slug", {
    body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    headers: { accept: "application/json, text/event-stream" },
  });
  check("a malformed address answers 404 with a JSON-RPC error", malformed.status === 404 && malformed.json?.error?.code === -32000, `status ${malformed.status}`);
  const ghost = await connect(`/api/mcp/b/e2e-no-such-business-${RUN}`);
  const ghostDetails = await call(ghost, "get_business", {});
  check(
    "an endpoint for a business that isn't published says so",
    ghostDetails.isError && ghostDetails.data.error === "business_not_found" && ghostDetails.text.includes("isn't taking online bookings"),
    ghostDetails.text,
  );
  const get = await http("GET", own, { headers: { accept: "text/event-stream" } });
  check("GET answers 405: no standalone event stream", get.status === 405, `status ${get.status}`);
  const preflight = await http("OPTIONS", own, {
    headers: { origin: "https://inspector.example", "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
  });
  check("browsers may call it from any origin", preflight.status === 204 && preflight.headers.get("access-control-allow-origin") === "*");

  // ---- Where owners and crawlers find the endpoint.
  const page = await http("GET", `/b/${barber.slug}`);
  const ownUrl = `${SITE}${own}`;
  check("the booking page shows the business's own connector link", page.status === 200 && page.text.includes(ownUrl), `status ${page.status}`);
  const jsonLd = [...page.text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((match) => JSON.parse(match[1]));
  const targets = [jsonLd[0]?.potentialAction?.target ?? []].flat();
  check(
    "its JSON-LD offers the endpoint as a second way to reserve",
    targets.some((target) => target.urlTemplate === `${SITE}/b/${barber.slug}#book`) &&
      targets.some((target) => target.urlTemplate === ownUrl && target.httpMethod === "POST"),
    `${targets.length} entry points`,
  );
  const llms = await http("GET", "/llms.txt");
  check("llms.txt explains the per-business endpoints", llms.status === 200 && llms.text.includes("`/api/mcp/b/<slug>`"));
  // The edge keeps llms.txt for an hour on a deployment, so a business made
  // this minute may not be listed there yet; locally it always is.
  if (LOCAL) {
    check(
      "llms.txt lists the business with its own endpoint",
      llms.text.includes(`(${SITE}/b/${barber.slug}): `) && llms.text.includes(`[Its own MCP endpoint](${ownUrl})`),
    );
  } else {
    check("llms.txt lists businesses with their own endpoints", /\[Its own MCP endpoint\]\(https?:\/\/[^)]+\/api\/mcp\/b\/[a-z0-9-]+\)/.test(llms.text));
  }
} catch (error) {
  failures++;
  console.error("ERROR", error);
} finally {
  await Promise.all(clients.map((client) => client.close().catch(() => {})));
  for (const id of businessIds) {
    const { data, error } = await owner.from("businesses").delete().eq("id", id).select("id");
    if (error || data?.length !== 1) console.error(`cleanup: business ${id} not deleted`, error?.code ?? "");
  }
  if (ownerEmail) {
    console.log(`\nDelete the test user (${ownerEmail}) with:`);
    console.log(
      LOCAL
        ? `  aws amplifygen3 local backend user delete --email ${ownerEmail} --yes`
        : `  aws amplifygen3 backend user delete --env preview --email ${ownerEmail} --yes`,
    );
  }
}

console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
process.exitCode = failures ? 1 : 0;
