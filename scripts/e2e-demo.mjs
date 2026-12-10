// End-to-end check of the demo, against the local stack or a preview
// deployment where scripts/demo-seed.sql has run: the home page's way in, the
// demo booking page's banner, a visitor's booking showing up in the public
// owner view (/api/demo) as "First L." and nothing more, demo marking in the
// MCP tools and llms.txt, and the edge-cache headers. It also checks two
// site-wide things that need no account: robots.txt and the security headers.
//
// It signs up no one. It books one slot at the featured demo business with an
// @example.com contact, then cancels it; the daily clean-up removes it a day
// later. Its two MCP calls are logged under "E2E-Demo-Agent", which the demo's
// assistant stats would show for 30 days, so delete them afterwards:
//   aws amplifygen3 [local] db query [--env preview] \
//     "delete from public.agent_events where agent_client like 'E2E-Demo-Agent/%'"
//
//   SITE_URL=http://localhost:3000 RATE_LIMIT_BYPASS_TOKEN=<the environment's token> node scripts/e2e-demo.mjs

import { DateTime } from "luxon";

const SITE = process.env.SITE_URL?.replace(/\/$/, "");
if (!SITE) {
  console.error("Set SITE_URL.");
  process.exit(2);
}
const RUN = Date.now().toString(36);
const SLUG = "demo-marias-barbershop";
const BYPASS = process.env.RATE_LIMIT_BYPASS_TOKEN;
const BYPASS_HEADERS = BYPASS ? { "x-rate-limit-bypass": BYPASS } : {};

let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function http(method, path, { body, form, headers = {} } = {}) {
  let payload;
  if (body) {
    headers = { ...headers, "content-type": "application/json" };
    payload = JSON.stringify(body);
  } else if (form) {
    payload = new URLSearchParams(form);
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
    // HTML or text
  }
  return { status: response.status, headers: response.headers, text, json };
}

async function tool(name, args) {
  const response = await http("POST", "/api/mcp", {
    body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    headers: {
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
      "user-agent": `E2E-Demo-Agent/0.1 (run ${RUN})`,
    },
  });
  const line = response.text.split("\n").find((entry) => entry.startsWith("data: "));
  const json = response.json ?? (line ? JSON.parse(line.slice(6)) : null);
  const result = json?.result ?? {};
  return {
    data: result.structuredContent ?? {},
    text: (result.content ?? []).map((block) => block.text ?? "").join("\n"),
  };
}

// ---- The way in, and the demo booking page.
const home = await http("GET", "/");
check("home page links to the demo booking page and the owner view", home.text.includes(`href="/b/${SLUG}"`) && home.text.includes('href="/demo"'));

const page = await http("GET", `/b/${SLUG}`);
check("demo booking page loads", page.status === 200, `status ${page.status}`);
check("demo booking page says it's a demo", page.text.includes("Demo business.") && page.text.includes("bookings here are practice"));
check("demo booking page is kept out of search results", /<meta name="robots" content="noindex, follow"/.test(page.text));
check("demo booking page has no schema.org business data", !page.text.includes("application/ld+json"));

const demoPage = await http("GET", "/demo");
check("/demo loads", demoPage.status === 200, `status ${demoPage.status}`);

// ---- Site-wide: robots.txt and security headers.
const robots = await http("GET", "/robots.txt");
check(
  "robots.txt keeps crawlers out of owner pages and private links",
  robots.status === 200 && ["/dashboard", "/manage/", "/calendar/", "/api/"].every((path) => robots.text.includes(`Disallow: ${path}`)),
);
check(
  "pages can't be framed, and send nosniff, a referrer policy and HSTS",
  /frame-ancestors 'none'/.test(home.headers.get("content-security-policy") ?? "") &&
    home.headers.get("x-frame-options") === "DENY" &&
    home.headers.get("x-content-type-options") === "nosniff" &&
    Boolean(home.headers.get("referrer-policy")) &&
    /max-age=\d+/.test(home.headers.get("strict-transport-security") ?? ""),
  ["content-security-policy", "x-frame-options", "x-content-type-options", "referrer-policy", "strict-transport-security"]
    .map((name) => `${name}: ${home.headers.get(name) ? "set" : "missing"}`)
    .join(", "),
);

// ---- The demo API.
const list = await http("GET", "/api/demo");
const businesses = list.json?.businesses ?? [];
check("/api/demo lists the demo businesses, the featured one first", list.status === 200 && businesses[0]?.slug === SLUG, businesses.map((b) => b.slug).join(", "));
check("/api/demo is cached at the edge", /s-maxage=300/.test(list.headers.get("cache-control") ?? ""), list.headers.get("cache-control") ?? "");
const missing = await http("GET", `/api/demo/no-such-demo-${RUN}`);
check("/api/demo/<unknown>: 404", missing.status === 404, `status ${missing.status}`);
const bad = await http("GET", "/api/demo/Not%20A%20Slug");
check("/api/demo/<not a slug>: 404, not cached", bad.status === 404 && bad.headers.get("cache-control") === "no-store");
const view = await http("GET", `/api/demo/${SLUG}`);
check("/api/demo/<slug> is cached at the edge for 5 seconds", /s-maxage=5\b/.test(view.headers.get("cache-control") ?? ""), view.headers.get("cache-control") ?? "");
check("the owner view has sample bookings", (view.json?.bookings ?? []).some((booking) => booking.sample), `${view.json?.bookings?.length ?? 0} bookings`);

// ---- MCP and llms.txt mark the demo.
const found = await tool("find_businesses", { query: "barber", city: "Austin" });
const match = (found.data.results ?? []).find((result) => result.slug === SLUG);
check("find_businesses marks the demo business", match?.demo === true && found.text.includes("DEMO BUSINESS"), match ? `demo: ${match.demo}` : "not found");
const details = await tool("get_business", { slug: SLUG });
check("get_business marks the demo business", details.data.demo === true && details.text.includes("DEMO BUSINESS"));
const llms = await http("GET", "/llms.txt");
check("llms.txt marks the demo business", llms.text.includes(`/b/${SLUG})`) && llms.text.includes("Demo business: bookings here aren't real"));
check("llms.txt says how to try it without signing up", llms.text.includes("## Try it without signing up") && llms.text.includes("/demo)"));

// ---- A sample booking's request id (predictable by design) gives a stranger nothing.
const sampleDate = DateTime.now().setZone("America/Chicago").toISODate();
const anyService = details.data.services?.[0]?.service_id;
const replay = await http("POST", "/api/bookings", {
  body: {
    slug: SLUG,
    serviceId: anyService,
    start: DateTime.now().plus({ days: 3 }).toISO(),
    name: "Stranger",
    contact: `stranger-${RUN}@example.com`,
    requestId: `demo-sample-${sampleDate}-1`,
  },
});
check(
  "replaying a sample booking's request id with another contact returns no code or link",
  replay.status === 409 && replay.json?.error === "request_id_reused" && !replay.json?.booking && !replay.json?.manageUrl,
  `status ${replay.status} ${replay.json?.error ?? ""}`,
);

// ---- A visitor books; the owner view shows "First L." and nothing more.
const service = details.data.services?.find((item) => item.name === "Classic haircut") ?? details.data.services?.[0];
let booked = null;
const contact = `demo-visitor-${RUN}@example.com`;
for (let days = 2; days <= 6 && !booked; days++) {
  const date = DateTime.now().setZone("America/Chicago").plus({ days }).toISODate();
  const open = await http("GET", `/api/slots/${SLUG}/${service.service_id}/${date}`);
  for (const slot of (open.json?.slots ?? []).slice(-6)) {
    const attempt = await http("POST", "/api/bookings", {
      body: { slug: SLUG, serviceId: service.service_id, start: slot.start, name: "Quinn Demovisitor", contact, requestId: `e2e-demo-${RUN}` },
    });
    if (attempt.status === 201) {
      booked = attempt.json;
      break;
    }
    if (attempt.status !== 409) {
      check("book at the demo business", false, `status ${attempt.status} ${attempt.text.slice(0, 200)}`);
      break;
    }
  }
}
check("book at the demo business", Boolean(booked?.booking?.id));

if (booked?.booking?.id) {
  let row = null;
  let body = "";
  const started = Date.now();
  while (!row && Date.now() - started < 30_000) {
    const again = await http("GET", `/api/demo/${SLUG}`);
    body = again.text;
    row = (again.json?.bookings ?? []).find((booking) => booking.id === booked.booking.id) ?? null;
    if (!row) await sleep(2_000);
  }
  check("the booking shows up in the owner view", Boolean(row), `after ${((Date.now() - started) / 1000).toFixed(1)} s`);
  check("the owner view shows the customer as first name and initial", row?.customer_name === "Quinn D.", row?.customer_name ?? "");
  check(
    "the owner view leaves out the contact, the confirmation code and the full name",
    !body.includes(contact) && !body.includes(booked.booking.confirmation_code) && !body.includes("Demovisitor"),
  );
  check("a visitor's booking isn't marked as a sample", row?.sample === false);
  const shown = JSON.parse(body);
  const names = [
    ...(shown.stats?.assistants ?? []).map((stat) => stat.agent_client),
    ...(shown.bookings ?? []).map((booking) => booking.agent_client),
  ].filter(Boolean);
  check(
    "the owner view names assistants only from its fixed list",
    names.length > 0 && !names.some((name) => /E2E|e2e-|\//.test(name)),
    [...new Set(names)].join(", "),
  );

  // Cancel it, as the visitor would from the manage page.
  const token = booked.manageUrl ? new URL(booked.manageUrl).pathname.split("/").pop() : null;
  if (token) {
    const cancel = await http("POST", "/api/manage/cancel", { form: { token } });
    check("the visitor can cancel the demo booking", cancel.status === 303 && /result=cancelled/.test(cancel.headers.get("location") ?? ""), cancel.headers.get("location") ?? `status ${cancel.status}`);
  } else {
    console.log("NOTE  manage links aren't configured here: the booking stays until the daily clean-up.");
  }
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
