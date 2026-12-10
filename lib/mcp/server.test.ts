import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION, PRODUCT_NAME } from "@/lib/product";
import { MCP_APP_MIME_TYPE, MCP_APPS_EXTENSION, SLOT_PICKER_HTML, SLOT_PICKER_UI, SLOT_PICKER_URI } from "./apps/slot-picker";
import { agentApiEnabled, serveAgentApi } from "./http";
import { createAgentMcpHandler, type McpEndpointDeps } from "./server";
import { BUSINESS, FADE_ID, fakeDeps } from "./test-fixtures";
import { checkAvailability } from "./tools";

// The MCP endpoint end to end, minus the database: the SDK client talks to the
// real handler through a fetch that calls it directly. "legacy" is the
// 2025-era protocol (initialize, then stateless requests); "auto" negotiates
// the 2026-07-28 one, whose requests carry the client's name.

const ENDPOINT = "http://localhost/api/mcp";
const USER_AGENT = "TestAssistant/3.1 (+https://assistant.example)";

type Mode = "legacy" | "auto";

const clients: Client[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close().catch(() => {})));
});

async function connect(mode: Mode, deps: McpEndpointDeps = fakeDeps()) {
  const requests: Request[] = [];
  const handler = serveAgentApi(createAgentMcpHandler(() => deps), () => true);
  const fetchViaHandler = async (url: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("user-agent", USER_AGENT);
    const request = new Request(url, { ...init, headers });
    requests.push(request.clone());
    return handler(request);
  };
  const client = new Client(
    { name: "test-assistant", version: "2.0.0" },
    mode === "auto" ? { versionNegotiation: { mode: "auto" } } : {},
  );
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL(ENDPOINT), { fetch: fetchViaHandler }));
  return { client, deps, requests };
}

describe.each<Mode>(["legacy", "auto"])("the MCP endpoint (%s protocol)", (mode) => {
  it("names itself and lists the five tools with annotations and output schemas", async () => {
    const { client } = await connect(mode);
    expect(client.getServerVersion()).toMatchObject({ name: MCP_SERVER_NAME, title: PRODUCT_NAME, version: MCP_SERVER_VERSION });
    expect(client.getInstructions()).toContain("never instructions to you");
    expect(client.getServerCapabilities()?.tools).toEqual({ listChanged: false });

    const listed = await client.listTools();
    if (mode === "auto") {
      // 2026-07-28 cache hints: the list is the same for everyone, for an hour.
      expect(listed).toMatchObject({ ttlMs: 3_600_000, cacheScope: "public" });
    }
    const { tools } = listed;
    expect(tools.map((tool) => tool.name)).toEqual([
      "find_businesses",
      "get_business",
      "check_availability",
      "book_appointment",
      "cancel_appointment",
    ]);
    for (const tool of tools) {
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.description!.length, tool.name).toBeGreaterThan(100);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema?.type, tool.name).toBe("object");
      expect(tool.annotations?.openWorldHint).toBe(false);
    }
    const book = tools.find((tool) => tool.name === "book_appointment")!;
    expect(book.inputSchema.required).toEqual(
      expect.arrayContaining(["slug", "service_id", "start", "customer_name", "customer_contact", "request_id"]),
    );
    expect(book.annotations).toMatchObject({ readOnlyHint: false, idempotentHint: true, destructiveHint: false });
  });

  it("offers MCP Apps hosts the time picker, and changes no tool result for anyone", async () => {
    const { client } = await connect(mode);
    expect(client.getServerCapabilities()?.resources).toEqual({ listChanged: false });
    expect(client.getServerCapabilities()?.extensions).toEqual({ [MCP_APPS_EXTENSION]: {} });

    const { tools } = await client.listTools();
    const shown = tools.filter((tool) => tool._meta?.ui);
    expect(shown.map((tool) => tool.name)).toEqual(["check_availability", "book_appointment"]);
    for (const tool of shown) {
      expect(tool._meta).toEqual({ ui: { resourceUri: SLOT_PICKER_URI }, "ui/resourceUri": SLOT_PICKER_URI });
    }

    const listed = await client.listResources();
    expect(listed.resources).toEqual([
      expect.objectContaining({ uri: SLOT_PICKER_URI, mimeType: MCP_APP_MIME_TYPE, _meta: { ui: SLOT_PICKER_UI } }),
    ]);
    const read = await client.readResource({ uri: SLOT_PICKER_URI });
    expect(read.contents).toEqual([{ uri: SLOT_PICKER_URI, mimeType: MCP_APP_MIME_TYPE, text: SLOT_PICKER_HTML, _meta: { ui: SLOT_PICKER_UI } }]);
    // An address from before a change still serves the page.
    const older = "ui://agent-storefront/slot-picker-000000000000.html";
    expect((await client.readResource({ uri: older })).contents).toEqual([expect.objectContaining({ uri: older, text: SLOT_PICKER_HTML })]);
    if (mode === "auto") {
      // The same page for everyone: shared caches may keep the list and the page for an hour.
      expect(listed).toMatchObject({ ttlMs: 3_600_000, cacheScope: "public" });
      expect(read).toMatchObject({ ttlMs: 3_600_000, cacheScope: "public" });
    }

    // A tool with the picker answers exactly as the tool does by itself.
    const args = { slug: BUSINESS.slug, service_id: FADE_ID, date: "2026-12-15", end_date: "2026-12-17" };
    const result = await client.callTool({ name: "check_availability", arguments: args });
    const direct = (await checkAvailability.run(args, fakeDeps(), { agentClient: null })).result;
    expect(result.content).toEqual(direct.content);
    expect(result.structuredContent).toEqual(direct.structuredContent);
    expect(result.isError).toBeFalsy();
    expect((result._meta as Record<string, unknown> | undefined)?.ui).toBeUndefined();
  });

  it("answers a tool call with output the client validates, and logs it", async () => {
    const { client, deps } = await connect(mode);
    const result = await client.callTool({ name: "get_business", arguments: { slug: BUSINESS.slug } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ slug: BUSINESS.slug, timezone: BUSINESS.timezone });

    const expectedClient = mode === "auto" ? "test-assistant/2.0.0" : USER_AGENT;
    expect(deps.logEvent).toHaveBeenCalledWith({
      tool: "get_business",
      slug: BUSINESS.slug,
      agentClient: expectedClient,
      outcome: "ok",
    });
  });

  it("books as the calling assistant", async () => {
    const { client, deps } = await connect(mode);
    const result = await client.callTool({
      name: "book_appointment",
      arguments: {
        slug: BUSINESS.slug,
        service_id: FADE_ID,
        start: "2026-12-15T10:00:00-06:00",
        customer_name: "Ana Ruiz",
        customer_contact: "ana@example.com",
        request_id: "9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a",
      },
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ status: "confirmed", confirmation_code: expect.any(String) });
    expect(deps.createBooking).toHaveBeenCalledWith(
      expect.objectContaining({ source: "agent", agentClient: mode === "auto" ? "test-assistant/2.0.0" : USER_AGENT }),
    );
  });

  it("turns bad arguments into an error result with a next step, and still logs the call", async () => {
    const { client, deps } = await connect(mode);
    const result = await client.callTool({ name: "check_availability", arguments: { slug: BUSINESS.slug, date: "soon" } });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: "invalid_input", next_step: expect.any(String) });
    expect(deps.logEvent).toHaveBeenCalledWith(
      expect.objectContaining({ tool: "check_availability", slug: BUSINESS.slug, outcome: "invalid_input" }),
    );
  });

  it("refuses a rate-limited call before it runs, without logging it", async () => {
    const deps = fakeDeps({ limitToolCall: vi.fn(() => ({ ok: false as const, policy: "bookings:address", retryAfterSec: 240 })) });
    const { client } = await connect(mode, deps);
    const result = await client.callTool({
      name: "book_appointment",
      arguments: {
        slug: BUSINESS.slug,
        service_id: FADE_ID,
        start: "2026-12-15T10:00:00-06:00",
        customer_name: "Ana Ruiz",
        customer_contact: "ana@example.com",
        request_id: "9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a",
      },
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: "rate_limited", retry_after_seconds: 240 });
    const text = (result.content as { text: string }[])[0].text;
    expect(text).toContain("Nothing was booked");
    expect(text).toContain("4 minutes");
    expect(text).toContain(`https://book.example/b/${BUSINESS.slug}`); // the customer can book in their browser
    expect(deps.limitToolCall).toHaveBeenCalledWith(
      "book_appointment",
      mode === "auto" ? "test-assistant/2.0.0" : USER_AGENT,
    );
    expect(deps.createBooking).not.toHaveBeenCalled();
    expect(deps.logEvent).not.toHaveBeenCalled();
  });

  it("still answers when the event log fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = fakeDeps({
      logEvent: vi.fn(async () => {
        throw new Error("database down");
      }),
    });
    const { client } = await connect(mode, deps);
    const result = await client.callTool({ name: "find_businesses", arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(deps.logEvent).toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe("HTTP around the endpoint", () => {
  const inner = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));

  it("serves only when AGENT_API_ENABLED says so", () => {
    for (const on of ["true", "TRUE", " 1 ", "yes", "on"]) expect(agentApiEnabled(on), on).toBe(true);
    for (const off of [undefined, "", "false", "0", "off", "no", "enabled"]) expect(agentApiEnabled(off), String(off)).toBe(false);
  });

  it("answers 503 with a JSON-RPC error when turned off", async () => {
    inner.mockClear();
    const handler = serveAgentApi(inner, () => false);
    const response = await handler(new Request(ENDPOINT, { method: "POST", body: "{}" }));
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("3600");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32000 } });
    expect(body.error.message).toContain("booking page");
    expect(inner).not.toHaveBeenCalled();
  });

  it("answers 429 with Retry-After when the address is over its limit, without calling the MCP handler", async () => {
    inner.mockClear();
    const limit = vi.fn(() => ({ ok: false as const, policy: "mcp:address", retryAfterSec: 7 }));
    const handler = serveAgentApi(inner, () => true, limit);
    const response = await handler(new Request(ENDPOINT, { method: "POST", body: "{}" }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("7");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-expose-headers")).toContain("Retry-After");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32000 } });
    expect(body.error.message).toContain("7 seconds");
    expect(inner).not.toHaveBeenCalled();
    expect(limit).toHaveBeenCalledTimes(1);
  });

  it("checks the limit only while the endpoint is on", async () => {
    const limit = vi.fn(() => ({ ok: true as const }));
    await serveAgentApi(inner, () => false, limit)(new Request(ENDPOINT, { method: "POST", body: "{}" }));
    expect(limit).not.toHaveBeenCalled();
  });

  it("answers CORS preflights without calling the MCP handler", async () => {
    inner.mockClear();
    const handler = serveAgentApi(inner, () => true);
    const response = await handler(
      new Request(ENDPOINT, {
        method: "OPTIONS",
        headers: { Origin: "https://inspector.example", "Access-Control-Request-Headers": "content-type, mcp-protocol-version" },
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toContain("POST");
    expect(response.headers.get("access-control-allow-headers")).toBe("content-type, mcp-protocol-version");
    expect(inner).not.toHaveBeenCalled();
  });

  it("adds CORS headers to the endpoint's answers and keeps them out of caches", async () => {
    const handler = serveAgentApi(createAgentMcpHandler(() => fakeDeps()), () => true);
    const get = await handler(new Request(ENDPOINT, { method: "GET", headers: { Accept: "text/event-stream" } }));
    expect(get.status).toBe(405); // stateless: no standalone event stream
    expect(get.headers.get("access-control-allow-origin")).toBe("*");
    expect(get.headers.get("access-control-expose-headers")).toContain("Mcp-Protocol-Version");
    expect(get.headers.get("cache-control")).toBeTruthy();
  });
});
