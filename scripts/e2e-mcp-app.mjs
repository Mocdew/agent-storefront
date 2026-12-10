// End-to-end check of the MCP Apps time picker (lib/mcp/apps/slot-picker.ts)
// against the local stack or a preview deployment. It reads the page the
// deployed server actually serves (as compiled by Next.js), checks that it
// loads nothing and that its content security policy matches its script and
// stylesheet, then runs it in a simulated MCP Apps host: the page shows real
// open times, the user picks one, confirms with a name and contact, and the
// host forwards the page's book_appointment call to the business's endpoint,
// as Claude does. Then it checks the booking in the database.
//
// Never run it against production: it signs up a test owner and books.
//
//   AMPLIFY_BACKEND_URL=http://localhost:3001 AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local \
//   SITE_URL=http://localhost:3000 E2E_PASSWORD="$(openssl rand -base64 18)" \
//   RATE_LIMIT_BYPASS_TOKEN=<the environment's token> node scripts/e2e-mcp-app.mjs
//
// The site must have AGENT_API_ENABLED=true. The script deletes the business
// it creates (its services, hours, bookings and agent events go with it) and
// prints the test owner as "test user: <email>". Delete that user afterwards:
//   local:   aws amplifygen3 local backend user delete --email <email> --yes
//   preview: aws amplifygen3 backend user delete --env preview --email <email> --yes

import { createHash } from "node:crypto";
import { createClientFromEnv } from "@aws-amplifygen3/backend-client-js";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Window } from "happy-dom";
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
const HOST_CLIENT = { name: "e2e-mcp-app", version: "1.0.0" };
const HOST_LABEL = `${HOST_CLIENT.name}/${HOST_CLIENT.version}`;
const UI_EXTENSION = "io.modelcontextprotocol/ui";
const MIME = "text/html;profile=mcp-app";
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

const clients = [];
async function connect(path) {
  const client = new Client(HOST_CLIENT, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${SITE}${path}`), { requestInit: { headers: BYPASS_HEADERS } }));
  clients.push(client);
  return client;
}

const sha256 = (text) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(what, test, timeoutMs = 20000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const value = test();
    if (value) return value;
    await sleep(25);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/**
 * Runs the page in happy-dom with a simulated MCP Apps host as window.parent.
 * The host answers ui/initialize, sends the tool's input and result once the
 * page is ready, and forwards the page's tools/call to the MCP server.
 */
function runPage(html, { toolName, args, result, client }) {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  if (!script) throw new Error("the page has no script");
  const window = new Window({ url: "https://sandbox.e2e.example/" });
  window.document.body.innerHTML = '<main id="app"></main>';
  const fromPage = [];
  const deliver = (message) =>
    setTimeout(() => window.dispatchEvent(new window.MessageEvent("message", { data: message, source: host })), 0);
  const host = {
    postMessage(raw) {
      const message = JSON.parse(JSON.stringify(raw));
      fromPage.push(message);
      const reply = (value) => deliver({ jsonrpc: "2.0", id: message.id, result: value });
      if (message.method === "ui/initialize") {
        reply({
          protocolVersion: "2026-01-26",
          hostInfo: { name: "e2e-host", version: "1.0.0" },
          hostCapabilities: { serverTools: {}, message: { text: {} }, updateModelContext: { text: {} }, openLinks: {} },
          hostContext: { theme: "light", locale: "en-US", displayMode: "inline", toolInfo: { tool: { name: toolName } } },
        });
      } else if (message.method === "ui/notifications/initialized") {
        deliver({ jsonrpc: "2.0", method: "ui/notifications/tool-input", params: { arguments: args } });
        deliver({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: result });
      } else if (message.method === "tools/call") {
        client.callTool(message.params).then(reply, (error) =>
          deliver({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: String(error?.message ?? error) } }),
        );
      } else if (message.id !== undefined) {
        reply({});
      }
    },
  };
  const view = new Proxy(window, {
    get(target, key) {
      if (key === "parent") return host;
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  new Function("window", script)(view);
  const app = window.document.getElementById("app");
  const buttonNamed = (label) => Array.from(app.querySelectorAll("button")).find((button) => button.textContent.trim() === label);
  const type = (selector, value) => {
    const input = app.querySelector(selector);
    input.value = value;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  };
  return { window, app, fromPage, buttonNamed, type };
}

let owner;
let ownerEmail;
let businessId;

try {
  owner = createClientFromEnv();
  ownerEmail = `e2e-mcp-app-${RUN}@example.com`;
  console.log("test user:", ownerEmail);
  const up = await owner.auth.signUp.email({ email: ownerEmail, password: PASSWORD, name: "E2E MCP App" });
  if (up.error) throw new Error(`sign-up: ${up.error.code} ${up.error.message}`);
  if (!up.data.session) {
    const signIn = await owner.auth.signIn.email({ email: ownerEmail, password: PASSWORD });
    if (signIn.error) throw new Error(`sign-in: ${signIn.error.code} ${signIn.error.message}`);
  }

  // A published barbershop, open around the clock, so tomorrow always has times.
  const business = must(
    await owner
      .from("businesses")
      .insert({
        slug: `e2e-app-barber-${RUN}`,
        name: `E2E App Barber ${RUN}`,
        category: "barbershop",
        description: "A test barbershop for the MCP Apps check.",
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
    "create the business",
  );
  businessId = business.id;
  const [service] = must(
    await owner
      .from("services")
      .insert([{ business_id: business.id, sort_order: 0, currency: "USD", name: "Skin fade", duration_min: 45, price_cents: 3500 }])
      .select(),
    "create the service",
  );
  const allWeek = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
  must(await owner.rpc("replace_weekly_hours", { p_business_id: business.id, p_hours: allWeek }), "set the hours");
  must(await owner.from("businesses").update({ published: true }).eq("id", business.id).select().single(), "publish");

  // ---- What a host learns from each endpoint.
  const own = await connect(`/api/mcp/b/${business.slug}`);
  const directory = await connect("/api/mcp");
  let uri = null;
  let html = null;
  for (const [label, client] of [["its own endpoint", own], ["the directory endpoint", directory]]) {
    check(
      `${label} declares the MCP Apps extension`,
      JSON.stringify(client.getServerCapabilities()?.extensions?.[UI_EXTENSION]) === "{}",
      JSON.stringify(client.getServerCapabilities()?.extensions ?? null),
    );
    const { tools } = await client.listTools();
    const shown = tools.filter((tool) => tool._meta?.ui?.resourceUri);
    const pointer = shown[0]?._meta.ui.resourceUri;
    check(
      `${label} shows the picker with check_availability and book_appointment only`,
      JSON.stringify(shown.map((tool) => tool.name)) === JSON.stringify(["check_availability", "book_appointment"]) &&
        shown.every((tool) => tool._meta.ui.resourceUri === pointer && tool._meta["ui/resourceUri"] === pointer),
      pointer,
    );
    const { resources } = await client.listResources();
    check(`${label} lists the page`, resources.some((resource) => resource.uri === pointer && resource.mimeType === MIME));
    const { contents } = await client.readResource({ uri: pointer });
    const page = contents[0];
    check(
      `${label} serves the page with no outside domains allowed`,
      page?.mimeType === MIME &&
        JSON.stringify(page?._meta?.ui?.csp) === JSON.stringify({ connectDomains: [], resourceDomains: [] }) &&
        page?.text?.startsWith("<!doctype html>"),
      `${page?.text?.length ?? 0} bytes`,
    );
    if (html === null) {
      uri = pointer;
      html = page.text;
    } else {
      check("both endpoints serve the same page at the same address", pointer === uri && page.text === html);
    }
  }
  const older = await own.readResource({ uri: "ui://agent-storefront/slot-picker-000000000000.html" });
  check("an older address of the page still serves it", older.contents[0]?.text === html);

  // ---- The page as served: self-contained, and its CSP matches it.
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? "";
  check(
    "its content security policy lets in only its own script and stylesheet",
    csp.includes("default-src 'none'") &&
      csp.includes(`script-src ${sha256(script)}`) &&
      csp.includes(`style-src ${sha256(style)}`) &&
      csp.includes("connect-src 'none'") &&
      !/unsafe|\*/.test(csp),
    csp.slice(0, 60),
  );
  check(
    "it loads nothing from anywhere",
    !/\s(src|href|action)=/i.test(html) && !/https?:\/\//.test(html) && !/@import|url\(/.test(style),
  );
  check(
    "its script is self-contained as compiled",
    script.length > 1000 && !/\brequire\(|\bimport\b|__name|_object_spread|__turbopack|__webpack/.test(script),
    `${script.length} characters`,
  );

  // ---- A booking through the page, in a simulated host.
  const tomorrow = DateTime.now().setZone(ZONE).plus({ days: 1 }).toISODate();
  const args = { service_id: service.id, date: tomorrow };
  const result = await own.callTool({ name: "check_availability", arguments: args });
  check("check_availability has times tomorrow", !result.isError && result.structuredContent?.slots?.length > 0);
  const page = runPage(html, { toolName: "check_availability", args, result, client: own });
  const init = await waitFor("ui/initialize", () => page.fromPage.find((message) => message.method === "ui/initialize"));
  check("the page introduces itself to the host", init.params?.protocolVersion === "2026-01-26" && init.params?.appInfo?.name === "agent-storefront-slot-picker");
  const slots = await waitFor("open times", () => {
    const found = Array.from(page.app.querySelectorAll("button.slot"));
    return found.length ? found : null;
  });
  check("the page shows the open times", slots.length > 0 && page.app.textContent.includes(business.name), `${slots.length} shown`);

  const picked = slots[0];
  const start = picked.getAttribute("data-start");
  picked.click();
  await waitFor("the confirm step", () => page.app.textContent.includes("Confirm your booking"));
  check(
    "picking a time asks the user to confirm first, booking nothing yet",
    !page.fromPage.some((message) => message.method === "tools/call") && page.app.querySelector("dl")?.textContent.includes("$35"),
  );
  page.type("#customer-name", "E2E Picker");
  page.type("#customer-contact", `e2e-picker-${RUN}@example.com`);
  page.app.querySelector("button.primary").click();
  const code = await waitFor("the booked card", () => page.app.querySelector(".code strong")?.textContent);
  const call = page.fromPage.find((message) => message.method === "tools/call");
  check(
    "the page books through the host with the user's details",
    call?.params?.name === "book_appointment" &&
      call.params.arguments.start === start &&
      call.params.arguments.customer_name === "E2E Picker" &&
      call.params.arguments.request_id?.length >= 8,
    code,
  );
  const told = await waitFor("the chat message", () => page.fromPage.find((message) => message.method === "ui/message"));
  check("the page tells the assistant what it booked", told.params?.content?.[0]?.text?.includes(`Confirmation code: ${code}.`));

  const rows = must(
    await owner.from("bookings").select("confirmation_code, source, agent_client, customer_name, status").eq("business_id", business.id),
    "read the bookings",
  );
  check(
    "the business has that booking, made by the assistant's host",
    rows.length === 1 && rows[0].confirmation_code === code && rows[0].source === "agent" && rows[0].agent_client === HOST_LABEL &&
      rows[0].customer_name === "E2E Picker" && rows[0].status === "confirmed",
    JSON.stringify(rows.map((row) => [row.source, row.agent_client, row.status])),
  );

  // A retry with the page's request_id is the same booking, not a second one.
  const retry = await own.callTool({ name: "book_appointment", arguments: call.params.arguments });
  check(
    "a retry with the page's request_id returns the same booking",
    !retry.isError && retry.structuredContent?.replayed === true && retry.structuredContent?.confirmation_code === code,
  );
  await page.window.happyDOM.close();
} catch (error) {
  failures++;
  console.error("ERROR", error);
} finally {
  await Promise.all(clients.map((client) => client.close().catch(() => {})));
  if (businessId) {
    const { data, error } = await owner.from("businesses").delete().eq("id", businessId).select("id");
    if (error || data?.length !== 1) console.error(`cleanup: business ${businessId} not deleted`, error?.code ?? "");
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
