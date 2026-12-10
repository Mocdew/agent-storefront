// End-to-end check of the rate limits (lib/rate-limit.ts), against the local
// stack or a preview deployment. It sends requests that are refused before
// any database work (an empty booking, a made-up manage token, MCP pings)
// until the limit answers 429, then checks the refusal and that a forged
// address header or a wrong bypass token doesn't get round it.
//
// Never run it against production: it uses up this machine's address's
// booking and cancellation allowance there for up to a day.
//
//   SITE_URL=http://localhost:3000 node scripts/e2e-rate-limits.mjs
//
// It needs no test user and saves nothing: refused tool calls aren't logged.
// On a deployment, a tool call that reaches another server instance runs and
// is logged in agent_events under the client name the script prints, with no
// business and no customer data; delete any such rows afterwards with
//   aws amplifygen3 db query --env preview "delete from public.agent_events where agent_client = '<name>'"
// On a deployment, run it on a quiet one, before the other end-to-end scripts:
// they make Amplify start more server instances, and the request budget below
// may not fill all of them (on Dec 10, after them, at least 7 were running and
// no limit answered 429).
// Locally the dev server takes X-Forwarded-For from the client, so each run
// sends a made-up documentation address of its own and starts with fresh
// limits; the other end-to-end scripts keep theirs.

const SITE = process.env.SITE_URL?.replace(/\/$/, "");
if (!SITE) {
  console.error("Set SITE_URL.");
  process.exit(2);
}
const LOCAL = ["localhost", "127.0.0.1"].includes(new URL(SITE).hostname);
const RUN = Date.now().toString(36);
const ASSISTANT = `e2e-rate-limits/${RUN}`;
// Each server instance counts on its own, so on a deployment a request can
// reach an instance that hasn't counted this address yet: keep trying.
const MAX_TRIES = LOCAL ? 1 : 4;
// Locally only: this run's own address (198.51.100.0/24 is reserved for documentation).
const RUN_ADDRESS = LOCAL ? { "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 254) + 1}` } : {};

let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

async function post(path, { json, form, headers = {} } = {}) {
  const init = { method: "POST", headers: { ...RUN_ADDRESS, ...headers }, redirect: "manual" };
  if (json !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(json);
  } else if (form) {
    init.body = new URLSearchParams(form);
  }
  const response = await fetch(`${SITE}${path}`, init);
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // plain text or an event stream
  }
  return { status: response.status, headers: response.headers, text, body };
}

/** Sends `send()` until it answers 429, at most `limit` × MAX_TRIES + 1 times. */
async function until429(limit, send) {
  const statuses = [];
  for (let i = 0; i < limit * MAX_TRIES + 1; i++) {
    const response = await send(i);
    statuses.push(response.status);
    if (response.status === 429) return { response, count: i + 1, statuses };
  }
  return { response: null, count: statuses.length, statuses };
}

function summary(statuses) {
  const counts = {};
  for (const status of statuses) counts[status] = (counts[status] ?? 0) + 1;
  return Object.entries(counts)
    .map(([status, count]) => `${count}×${status}`)
    .join(" ");
}

const randomIp = () => `203.0.113.${Math.floor(Math.random() * 254) + 1}`;
const forged = () => ({ "x-forwarded-for": randomIp(), "cloudfront-viewer-address": `${randomIp()}:443` });

const mcpHeaders = {
  accept: "application/json, text/event-stream",
  "mcp-protocol-version": "2025-06-18",
  "user-agent": ASSISTANT,
};

try {
  // ---- Bookings: 10 per 10 minutes per address. An empty body is refused before the database.
  const bookings = await until429(10, () => post("/api/bookings", { json: {} }));
  check(
    "booking attempts: the 11th from one address gets 429",
    bookings.response !== null && (!LOCAL || bookings.count === 11),
    `${summary(bookings.statuses)} in ${bookings.count} requests`,
  );
  if (bookings.response) {
    const retry = Number(bookings.response.headers.get("retry-after"));
    check(
      "a refused booking says why and when to try again",
      bookings.response.body?.error === "rate_limited" &&
        /Wait \d+ (seconds?|minutes)/.test(bookings.response.body?.message ?? "") &&
        retry >= 1 &&
        bookings.response.body?.retryAfter === retry &&
        bookings.response.headers.get("cache-control") === "no-store",
      `Retry-After ${retry}: ${bookings.response.body?.message}`,
    );
    const wrongToken = await post("/api/bookings", { json: {}, headers: { "x-rate-limit-bypass": "x".repeat(64) } });
    check("a wrong bypass token is still refused", wrongToken.status === 429, `status ${wrongToken.status}`);
    if (process.env.RATE_LIMIT_BYPASS_TOKEN) {
      const bypass = await post("/api/bookings", {
        json: {},
        headers: { "x-rate-limit-bypass": process.env.RATE_LIMIT_BYPASS_TOKEN },
      });
      check("the environment's bypass token gets past the limit", bypass.status === 400, `status ${bypass.status}`);
    }
    if (!LOCAL) {
      // Locally the dev server takes X-Forwarded-For from the client; a deployment sits behind the CDN.
      const spoofed = [];
      for (let i = 0; i < 5; i++) spoofed.push((await post("/api/bookings", { json: {}, headers: forged() })).status);
      check(
        "forged X-Forwarded-For and CloudFront-Viewer-Address headers don't get round the limit",
        spoofed.every((status) => status === 429),
        spoofed.join(" "),
      );
    }
  }

  // ---- Cancelling from a manage page: 10 per 10 minutes per address. A made-up token is refused before the database.
  const cancels = await until429(10, () => post("/api/manage/cancel", { form: { token: "not-a-real-token" } }));
  check(
    "cancel attempts: the 11th from one address gets 429",
    cancels.response !== null && (!LOCAL || cancels.count === 11),
    `${summary(cancels.statuses)} in ${cancels.count} requests`,
  );
  if (cancels.response) {
    check(
      "a refused cancel answers in plain words with Retry-After",
      /Wait \d+/.test(cancels.response.text) && Number(cancels.response.headers.get("retry-after")) >= 1,
      cancels.response.text,
    );
  }

  // ---- MCP tools share those allowances: booking and cancelling are refused at once now.
  for (const [tool, args, words] of [
    [
      "book_appointment",
      {
        slug: "no-such-business",
        service_id: "00000000-0000-4000-8000-000000000000",
        start: "2030-01-01T10:00:00Z",
        customer_name: "Nobody",
        customer_contact: "nobody@example.com",
        request_id: `e2e-rate-limits-${RUN}`,
      },
      "Nothing was booked",
    ],
    ["cancel_appointment", { confirmation_code: "NOT-A-CODE", customer_contact: "nobody@example.com" }, "Nothing was cancelled"],
  ]) {
    let refusal = null;
    const seen = [];
    for (let i = 0; i < MAX_TRIES && !refusal; i++) {
      const response = await post("/api/mcp", {
        headers: mcpHeaders,
        json: { jsonrpc: "2.0", id: i + 1, method: "tools/call", params: { name: tool, arguments: args } },
      });
      const line = response.text.split("\n").find((entry) => entry.startsWith("data: "));
      const result = (response.body ?? (line ? JSON.parse(line.slice(6)) : null))?.result;
      seen.push(result?.structuredContent?.error ?? response.status);
      if (result?.structuredContent?.error === "rate_limited") refusal = result;
    }
    const text = refusal?.content?.[0]?.text ?? "";
    check(
      `MCP ${tool} shares the address's allowance with the web pages, and is refused`,
      refusal !== null && refusal.isError === true && refusal.structuredContent.retry_after_seconds >= 1 && text.includes(words),
      text || seen.join(" "),
    );
  }

  // ---- Every MCP request: 120 a minute per address. Pings are answered without the database.
  const pings = await until429(120, (i) =>
    post("/api/mcp", { headers: mcpHeaders, json: { jsonrpc: "2.0", id: 1000 + i, method: "ping" } }),
  );
  check(
    "MCP requests: one address is refused after 120 in a minute",
    pings.response !== null && (!LOCAL || pings.count >= 100),
    `${summary(pings.statuses)} in ${pings.count} requests`,
  );
  if (pings.response) {
    check(
      "the 429 is a JSON-RPC error with Retry-After and CORS",
      pings.response.body?.error?.code === -32000 &&
        Number(pings.response.headers.get("retry-after")) >= 1 &&
        pings.response.headers.get("access-control-allow-origin") === "*",
      pings.response.body?.error?.message,
    );
  }
  const preflight = await fetch(`${SITE}/api/mcp`, {
    method: "OPTIONS",
    headers: { ...RUN_ADDRESS, origin: "https://inspector.example", "access-control-request-method": "POST" },
  });
  check("CORS preflights are never refused", preflight.status === 204, `status ${preflight.status}`);
} catch (error) {
  failures++;
  console.error("ERROR", error);
}

console.log(`\nagent_events rows from this run are under agent_client '${ASSISTANT}'.`);
if (failures && !LOCAL) {
  console.log(
    "If no limit answered 429 at all, the requests were probably spread over many server instances, each counting on " +
      "its own. Run this again on a quiet deployment, before the other end-to-end scripts.",
  );
}
console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
process.exitCode = failures ? 1 : 0;
