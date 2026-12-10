// End-to-end check of the MCP endpoint (/api/mcp), against the local stack or
// a preview deployment: the five tools through the MCP client SDK (2026-07-28
// protocol) and as a raw 2025-era request, retried and refused bookings,
// cancelling by confirmation code and by manage link, the web form's manage
// link, and what bookings and agent_events record.
//
// Never run it against production: it signs up a test owner and books.
//
//   AMPLIFY_BACKEND_URL=http://localhost:3001 AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local \
//   SITE_URL=http://localhost:3000 E2E_PASSWORD="$(openssl rand -base64 18)" \
//   RATE_LIMIT_BYPASS_TOKEN=<the environment's token> node scripts/e2e-mcp.mjs
//
// The site must have AGENT_API_ENABLED=true and a MANAGE_LINK_SECRET. The
// script deletes the business it creates (its services, hours, bookings and
// agent events go with it) and prints the test owner as "test user: <email>".
// Delete that user afterwards:
//   local:   aws amplifygen3 local backend user delete --email <email> --yes
//   preview: aws amplifygen3 backend user delete --env preview --email <email> --yes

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
const ASSISTANT = { name: "e2e-mcp", version: "1.0.0" };
const ASSISTANT_LABEL = `${ASSISTANT.name}/${ASSISTANT.version}`;
const LEGACY_USER_AGENT = `E2E-Legacy-Agent/0.1 (run ${RUN})`;
// The environment's rate limit bypass token (never set on production), so
// this run's quick bookings and cancellations aren't refused.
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

async function http(method, path, { body, form, headers = {} } = {}) {
  let payload;
  if (body) {
    headers = { ...headers, "content-type": "application/json" };
    payload = JSON.stringify(body);
  } else if (form) {
    payload = new URLSearchParams(form); // sent as application/x-www-form-urlencoded
  }
  const response = await fetch(`${SITE}${path}`, {
    method,
    headers: { ...BYPASS_HEADERS, ...headers },
    body: payload,
    redirect: "manual",
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // HTML, an event stream, or empty
  }
  return { status: response.status, headers: response.headers, text, json };
}

/** A tool call through the MCP client: the result's error flag, structured content and text. */
async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  return {
    isError: result.isError === true,
    data: result.structuredContent ?? {},
    text: (result.content ?? []).map((block) => block.text ?? "").join("\n"),
  };
}

/** A tools/call the way 2025-era clients send it: no envelope, so the User-Agent names the caller. */
async function legacyCall(name, args) {
  const response = await http("POST", "/api/mcp", {
    body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    headers: {
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
      "user-agent": LEGACY_USER_AGENT,
    },
  });
  const line = response.text.split("\n").find((entry) => entry.startsWith("data: "));
  return { status: response.status, json: response.json ?? (line ? JSON.parse(line.slice(6)) : null) };
}

const owners = [];

async function signUp(tag) {
  const client = createClientFromEnv();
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

let owner;
let businessId;
let assistant;

try {
  owner = await signUp("mcp");

  // ---- A published business, set up the way the dashboard does it.
  const slug = `e2e-mcp-${RUN}`;
  const city = `Quillmere ${RUN}`;
  const business = must(
    await owner
      .from("businesses")
      .insert({
        slug,
        name: `E2E Fade Studio ${RUN}`,
        category: "barbershop",
        description: "Fades, tapers and beard work. A test business for the MCP check.",
        phone: "(512) 555-0142",
        city,
        region: "TX",
        country: "US",
        timezone: ZONE,
        lead_time_min: 0,
        horizon_days: 60,
        slot_step_min: 30,
      })
      .select()
      .single(),
    "create business",
  );
  businessId = business.id;
  const services = must(
    await owner
      .from("services")
      .insert([
        {
          business_id: business.id,
          name: "Skin fade",
          description: "Clipper fade with a scissor finish.",
          duration_min: 45,
          price_cents: 3500,
          currency: "USD",
          tags: ["fade", "haircut"],
          sort_order: 0,
        },
        { business_id: business.id, name: "Beard trim", duration_min: 20, price_cents: 1500, currency: "USD", tags: ["beard"], sort_order: 1 },
      ])
      .select(),
    "create services",
  );
  const fade = services.find((service) => service.name === "Skin fade");
  const trim = services.find((service) => service.name === "Beard trim");
  const allWeek = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
  must(await owner.rpc("replace_weekly_hours", { p_business_id: business.id, p_hours: allWeek }), "set hours");
  must(await owner.from("businesses").update({ published: true }).eq("id", business.id).select().single(), "publish");

  // ---- Connect as an assistant would, in the 2026-07-28 protocol.
  assistant = new Client(ASSISTANT, { versionNegotiation: { mode: "auto" } });
  await assistant.connect(
    new StreamableHTTPClientTransport(new URL(`${SITE}/api/mcp`), { requestInit: { headers: BYPASS_HEADERS } }),
  );
  const server = assistant.getServerVersion();
  check("the server names itself", Boolean(server?.name && server?.title && server?.version), `${server?.name} "${server?.title}" ${server?.version}`);
  check("the server tells assistants how to book", (assistant.getInstructions() ?? "").includes("book_appointment"));

  const { tools } = await assistant.listTools();
  const names = tools.map((tool) => tool.name).sort();
  check(
    "tools/list has the five tools",
    JSON.stringify(names) ===
      JSON.stringify(["book_appointment", "cancel_appointment", "check_availability", "find_businesses", "get_business"]),
    names.join(", "),
  );
  check(
    "every tool has an output schema and annotations",
    tools.every((tool) => tool.outputSchema?.type === "object" && typeof tool.annotations?.readOnlyHint === "boolean"),
  );

  // ---- Find, read, check.
  const found = await call(assistant, "find_businesses", { query: "skin fade", city });
  const hit = found.data.results?.find((result) => result.slug === slug);
  check(
    "find_businesses finds the business by service and city",
    !found.isError && hit?.services?.[0]?.name === "Skin fade" && hit.services[0].matches_query === true,
    found.text.split("\n")[0],
  );
  check("find_businesses links the booking page", hit?.booking_page_url === `${SITE}/b/${slug}`, hit?.booking_page_url ?? "none");
  const typo = await call(assistant, "find_businesses", { query: "barbr", city: city.toLowerCase() });
  check("find_businesses forgives a typo", typo.data.results?.some((result) => result.slug === slug) === true, typo.text.split("\n")[0]);
  const nothing = await call(assistant, "find_businesses", { query: "underwater basket weaving", city });
  check("find_businesses says when nothing matches", !nothing.isError && nothing.data.count === 0, nothing.text);

  const details = await call(assistant, "get_business", { slug });
  check(
    "get_business gives hours, services and the time zone",
    !details.isError && details.data.hours?.length === 7 && details.data.services?.length === 2 && details.data.timezone === ZONE,
  );

  const tomorrow = DateTime.now().setZone(ZONE).plus({ days: 1 }).toISODate();
  const open = await call(assistant, "check_availability", { slug, service_id: fade.id, date: tomorrow });
  const slots = open.data.slots ?? [];
  check(`check_availability lists open times for ${tomorrow}`, !open.isError && slots.length >= 40, `${slots.length} open`);

  const invalid = await call(assistant, "check_availability", { slug, service_id: fade.id, date: "next tuesday" });
  check(
    "bad arguments get an error result that says what to fix",
    invalid.isError && invalid.data.error === "invalid_input" && invalid.data.next_step?.length > 0,
    invalid.text,
  );

  // ---- Book, retry, and refusals.
  const target = slots[10];
  const contact = `e2e-customer-${RUN}@example.com`;
  const bookArgs = {
    slug,
    service_id: fade.id,
    start: target.start,
    customer_name: "E2E Customer",
    customer_contact: contact,
    notes: "Booked by the MCP end-to-end check.",
    request_id: crypto.randomUUID(),
  };
  const booked = await call(assistant, "book_appointment", bookArgs);
  const code = booked.data.confirmation_code;
  check(
    "book_appointment books the time",
    !booked.isError && booked.data.status === "confirmed" && /^[2-9A-HJ-NP-Z]{8}$/.test(code ?? "") && booked.data.start === target.start,
    booked.text.split("\n")[0],
  );
  check(
    "the booking comes with a manage link",
    typeof booked.data.manage_url === "string" && booked.data.manage_url.startsWith(`${SITE}/manage/`),
    booked.data.manage_url ? "manage_url on this site" : "no manage_url",
  );

  const replay = await call(assistant, "book_appointment", bookArgs);
  check(
    "a retry with the same request_id returns the same booking",
    !replay.isError && replay.data.replayed === true && replay.data.confirmation_code === code,
  );
  const reused = await call(assistant, "book_appointment", { ...bookArgs, start: slots[14].start });
  check("the same request_id for another time is refused", reused.isError && reused.data.error === "request_id_reused", reused.text);
  const taken = await call(assistant, "book_appointment", {
    ...bookArgs,
    customer_contact: `e2e-other-${RUN}@example.com`,
    request_id: crypto.randomUUID(),
  });
  check(
    "a taken time is refused with the nearest open times",
    taken.isError &&
      taken.data.error === "slot_taken" &&
      taken.data.alternatives?.length > 0 &&
      !taken.data.alternatives.some((alternative) => alternative.start === target.start),
    taken.data.error,
  );
  const later = await call(assistant, "check_availability", { slug, service_id: fade.id, date: tomorrow });
  check("the booked time is no longer offered", !later.isError && !later.data.slots.some((slot) => slot.start === target.start));

  const rows = must(
    await owner.from("bookings").select("status, source, agent_client, confirmation_code").eq("business_id", business.id),
    "owner reads bookings",
  );
  const row = rows.find((entry) => entry.confirmation_code === code);
  check("exactly one booking was made", rows.length === 1, `${rows.length} bookings`);
  check(
    "the booking is recorded as the assistant's",
    row?.source === "agent" && row?.agent_client === ASSISTANT_LABEL,
    `${row?.source} ${row?.agent_client}`,
  );

  // ---- Cancel with the confirmation code.
  const wrong = await call(assistant, "cancel_appointment", { confirmation_code: code, customer_contact: `e2e-nobody-${RUN}@example.com` });
  check("cancelling with another contact is refused", wrong.isError && wrong.data.error === "not_found", wrong.text);
  const typed = `${code.slice(0, 4).toLowerCase()}-${code.slice(4).toLowerCase()}`;
  const cancelled = await call(assistant, "cancel_appointment", { confirmation_code: typed, customer_contact: contact.toUpperCase() });
  check(
    "cancel_appointment cancels with the code and contact, however they're typed",
    !cancelled.isError && cancelled.data.status === "cancelled" && cancelled.data.changed === true,
    cancelled.text,
  );
  const again = await call(assistant, "cancel_appointment", { confirmation_code: code, customer_contact: contact });
  check("cancelling again changes nothing", !again.isError && again.data.changed === false, again.text);
  const reopened = await call(assistant, "check_availability", { slug, service_id: fade.id, date: tomorrow });
  check("the cancelled time is offered again", reopened.data.slots?.some((slot) => slot.start === target.start) === true);

  // ---- Cancel with the manage link.
  const second = await call(assistant, "book_appointment", { ...bookArgs, start: slots[20].start, request_id: crypto.randomUUID() });
  const managePath = second.data.manage_url ? new URL(second.data.manage_url).pathname : "/manage/missing";
  const token = managePath.split("/").pop();
  const page = await http("GET", managePath);
  check(
    "the manage page shows the booking and a cancel button",
    page.status === 200 && page.text.includes(second.data.confirmation_code) && page.text.includes("Yes, cancel my booking"),
    `status ${page.status}`,
  );
  check(
    "the manage page is kept out of search engines and Referer headers",
    /<meta name="robots" content="noindex/.test(page.text) && /<meta name="referrer" content="no-referrer"/.test(page.text),
  );
  check("the manage page doesn't show the customer's contact", !page.text.includes(contact));
  const tampered = `${token.slice(0, 20)}${token[20] === "A" ? "B" : "A"}${token.slice(21)}`;
  check("a changed manage link is not found", (await http("GET", `/manage/${tampered}`)).status === 404);
  const forged = await http("POST", "/api/manage/cancel", { form: { token: tampered } });
  check("a changed token can't cancel", forged.status === 404, `status ${forged.status}`);

  const post = await http("POST", "/api/manage/cancel", { form: { token } });
  check(
    "the manage page's button cancels and goes back to the page",
    post.status === 303 && (post.headers.get("location") ?? "").endsWith(`/manage/${token}?result=cancelled`),
    `status ${post.status}`,
  );
  const after = await http("GET", `${managePath}?result=cancelled`);
  check(
    "the page then shows the booking cancelled, without the button",
    after.status === 200 && after.text.includes("Your booking is cancelled") && !after.text.includes("Yes, cancel my booking"),
  );
  const repost = await http("POST", "/api/manage/cancel", { form: { token } });
  check("pressing it again changes nothing", repost.status === 303 && (repost.headers.get("location") ?? "").endsWith("result=unchanged"));

  // ---- The web form's booking comes with a manage link too.
  const trimOpen = await call(assistant, "check_availability", { slug, service_id: trim.id, date: tomorrow });
  const web = await http("POST", "/api/bookings", {
    body: {
      slug,
      serviceId: trim.id,
      start: trimOpen.data.slots?.at(-1)?.start,
      name: "E2E Web Customer",
      contact: `e2e-web-${RUN}@example.com`,
      requestId: `e2e-web-${RUN}`,
    },
  });
  check(
    "a web booking's response carries a manage link",
    web.status === 201 && typeof web.json?.manageUrl === "string" && web.json.manageUrl.startsWith(`${SITE}/manage/`),
    `status ${web.status}`,
  );

  // ---- A 2025-era request: no envelope, so the User-Agent names the caller.
  const legacy = await legacyCall("get_business", { slug });
  check(
    "a 2025-era request without initialize works",
    legacy.status === 200 && legacy.json?.result?.structuredContent?.slug === slug,
    `status ${legacy.status}`,
  );

  const events = must(
    await owner.from("agent_events").select("tool, agent_client, outcome").eq("business_id", business.id),
    "owner reads agent events",
  );
  const logged = (tool, client, outcome) =>
    events.some((event) => event.tool === tool && event.agent_client === client && event.outcome === outcome);
  const expected = [
    ["get_business", "ok"],
    ["check_availability", "ok"],
    ["check_availability", "invalid_input"],
    ["book_appointment", "confirmed"],
    ["book_appointment", "replayed"],
    ["book_appointment", "request_id_reused"],
    ["book_appointment", "slot_taken"],
    ["cancel_appointment", "cancelled"],
    ["cancel_appointment", "already_cancelled"],
  ];
  const missing = expected.filter(([tool, outcome]) => !logged(tool, ASSISTANT_LABEL, outcome));
  check(
    "agent_events records each call with the assistant's name and outcome",
    missing.length === 0,
    missing.length ? `missing ${missing.map((entry) => entry.join(":")).join(", ")}` : `${events.length} events`,
  );
  check("a request without clientInfo is recorded under its User-Agent", logged("get_business", LEGACY_USER_AGENT, "ok"));
  check(
    "a cancellation that matched no booking isn't tied to the business",
    !events.some((event) => event.tool === "cancel_appointment" && event.outcome === "not_found"),
  );

  // ---- The owner's per-assistant stats (the assistant_stats view), and who can read them.
  const stats = must(
    await owner.from("assistant_stats").select("*").eq("business_id", business.id),
    "owner reads assistant stats",
  );
  const agentBookings = must(
    await owner.from("bookings").select("id").eq("business_id", business.id).eq("agent_client", ASSISTANT_LABEL),
    "owner reads bookings",
  );
  const mine = stats.find((row) => row.agent_client === ASSISTANT_LABEL);
  const myEvents = events.filter((event) => event.agent_client === ASSISTANT_LABEL);
  check(
    "the owner's assistant stats add up the assistant's calls, checks and bookings",
    mine?.calls === myEvents.length &&
      mine?.availability_checks === myEvents.filter((event) => event.tool === "check_availability").length &&
      mine?.bookings === agentBookings.length &&
      agentBookings.length > 0 &&
      Boolean(mine?.last_seen_at),
    JSON.stringify(mine),
  );
  const stranger = await signUp("mcp-other");
  const strangerStats = await stranger.from("assistant_stats").select("*").eq("business_id", business.id);
  const anonStats = await createClientFromEnv().from("assistant_stats").select("*").limit(1);
  check(
    "another owner sees none of the business's assistant stats, and the anonymous key can't read them",
    !strangerStats.error && strangerStats.data.length === 0 && anonStats.error?.code === "42501",
    `${strangerStats.data?.length ?? strangerStats.error?.code} rows, anon ${anonStats.error?.code ?? "read"}`,
  );

  // ---- The owner's calendar feed: a signed link, replaced or turned off from the dashboard.
  const feedAction = async (client, action) => {
    const session = client ? (await client.auth.getSession()).data.session : null;
    const response = await http("POST", "/api/owner/calendar", {
      body: { businessId: business.id, action },
      headers: session ? { authorization: `Bearer ${session.access_token}` } : {},
    });
    return { status: response.status, json: response.json };
  };
  const fetchFeed = async (url) => {
    const response = await fetch(url, { headers: BYPASS_HEADERS });
    return { status: response.status, type: response.headers.get("content-type"), cache: response.headers.get("cache-control"), text: await response.text() };
  };
  check("the calendar link needs the owner's sign-in", (await feedAction(null, "show")).status === 401);
  const feedOff = await feedAction(owner, "show");
  check("a new business has no calendar feed", feedOff.status === 200 && feedOff.json?.on === false && feedOff.json?.url === null, JSON.stringify(feedOff.json));
  const strangerFeed = await feedAction(stranger, "new");
  check("another owner can't make a calendar link for the business", strangerFeed.status === 404, `status ${strangerFeed.status}`);
  const firstFeed = await feedAction(owner, "new");
  const firstUrl = firstFeed.json?.url ?? "";
  check("the owner gets a calendar link", firstFeed.status === 200 && /\/calendar\/[A-Za-z0-9_-]{48}\.ics$/.test(firstUrl), `status ${firstFeed.status}`);
  const liveBookings = must(
    await owner
      .from("bookings")
      .select("id")
      .eq("business_id", business.id)
      .in("status", ["pending", "confirmed"]),
    "owner reads live bookings",
  );
  const cancelledBookings = must(
    await owner.from("bookings").select("id").eq("business_id", business.id).eq("status", "cancelled"),
    "owner reads cancelled bookings",
  );
  const feedFile = await fetchFeed(firstUrl);
  const uids = [...feedFile.text.matchAll(/^UID:([0-9a-f-]{36})@/gm)].map((match) => match[1]);
  check(
    "the feed is iCalendar with every live booking and no cancelled one, and isn't cached",
    feedFile.status === 200 &&
      feedFile.type?.startsWith("text/calendar") &&
      feedFile.cache?.includes("no-store") &&
      feedFile.text.startsWith("BEGIN:VCALENDAR\r\n") &&
      uids.length === liveBookings.length &&
      liveBookings.every((booking) => uids.includes(booking.id)) &&
      !cancelledBookings.some((booking) => uids.includes(booking.id)),
    `status ${feedFile.status}, ${uids.length} events for ${liveBookings.length} live bookings`,
  );
  const tamperedFeed = firstUrl.replace(/(.)\.ics$/, (_, last) => `${last === "A" ? "B" : "A"}.ics`);
  check("a changed calendar link is not found", (await fetchFeed(tamperedFeed)).status === 404);
  const secondFeed = await feedAction(owner, "new");
  check(
    "a new calendar link replaces the old one",
    secondFeed.json?.url !== firstUrl && (await fetchFeed(firstUrl)).status === 404 && (await fetchFeed(secondFeed.json.url)).status === 200,
  );
  const feedTurnedOff = await feedAction(owner, "off");
  check(
    "turning the feed off stops the link",
    feedTurnedOff.status === 200 && feedTurnedOff.json?.on === false && (await fetchFeed(secondFeed.json.url)).status === 404,
  );

  // ---- HTTP around the endpoint.
  const get = await http("GET", "/api/mcp", { headers: { accept: "text/event-stream" } });
  check("GET /api/mcp answers 405: no standalone event stream", get.status === 405, `status ${get.status}`);
  const preflight = await http("OPTIONS", "/api/mcp", {
    headers: {
      origin: "https://inspector.example",
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type, mcp-protocol-version",
    },
  });
  check(
    "browsers may call it from any origin (CORS preflight)",
    preflight.status === 204 && preflight.headers.get("access-control-allow-origin") === "*",
    `status ${preflight.status}`,
  );
} catch (error) {
  failures++;
  console.error("ERROR", error);
} finally {
  await assistant?.close().catch(() => {});
  if (owner && businessId) {
    const { data, error } = await owner.from("businesses").delete().eq("id", businessId).select("id");
    if (error || data?.length !== 1) console.error(`cleanup: business ${businessId} not deleted`, error?.code ?? "");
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
