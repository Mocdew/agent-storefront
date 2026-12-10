import { createHash } from "node:crypto";
import { Window } from "happy-dom";
import { afterEach, describe, expect, it } from "vitest";
import { BUSINESS, FADE_ID, fakeDeps, OPEN_SLOTS } from "../test-fixtures";
import { bookAppointment, checkAvailability } from "../tools";
import {
  SLOT_PICKER_CSP,
  SLOT_PICKER_HTML,
  SLOT_PICKER_SCRIPT,
  slotPickerToolMeta,
  SLOT_PICKER_URI,
  SLOT_PICKER_URI_TEMPLATE,
} from "./slot-picker";

// The slot picker's page, and its script run in a simulated MCP Apps host:
// happy-dom plays the iframe, and a fake window.parent records what the page
// posts and answers like a host would. Tool results come from the real tools
// on the shared fixtures, so the page is tested against their actual output.

type Message = { jsonrpc: "2.0"; id?: number; method?: string; params?: Record<string, unknown>; result?: unknown };
type ToolResult = Awaited<ReturnType<typeof checkAvailability.run>>["result"];

const windows: Window[] = [];

afterEach(async () => {
  await Promise.all(windows.splice(0).map((window) => window.happyDOM.close()));
});

const FULL_HOST = { serverTools: {}, message: {}, updateModelContext: {}, openLinks: {} };

/**
 * Runs the page's script in a fresh window, with a fake host as window.parent.
 * With manualTimers, the page's setTimeout only records its callbacks, for a
 * test to run.
 */
function launch(options: { manualTimers?: boolean } = {}) {
  const window = new Window({ url: "https://sandbox.example/" });
  windows.push(window);
  window.document.body.innerHTML = '<main id="app"></main>';
  const sent: Message[] = [];
  const host = {
    postMessage(message: unknown) {
      sent.push(JSON.parse(JSON.stringify(message)) as Message);
    },
  };
  const timers: { delay: number; run: () => void }[] = [];
  const view = new Proxy(window, {
    get(target, key) {
      if (key === "parent") return host;
      if (options.manualTimers && key === "setTimeout") {
        return (run: () => void, delay: number) => timers.push({ delay, run });
      }
      if (options.manualTimers && key === "clearTimeout") return () => {};
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  new Function("window", SLOT_PICKER_SCRIPT)(view);

  const app = window.document.getElementById("app")!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  function deliver(message: object) {
    window.dispatchEvent(new window.MessageEvent("message", { data: message, source: host as never }));
  }

  async function initialize(hostCapabilities: object = FULL_HOST, hostContext: object = { locale: "en-US", theme: "light" }) {
    const init = sent.find((message) => message.method === "ui/initialize")!;
    deliver({
      jsonrpc: "2.0",
      id: init.id,
      result: { protocolVersion: "2026-01-26", hostInfo: { name: "test-host", version: "1.0.0" }, hostCapabilities, hostContext },
    });
    await settle();
  }

  async function showResult(result: ToolResult) {
    deliver({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: result });
    await settle();
  }

  /** The requests the page sent with this method, in order. */
  function requests(method: string) {
    return sent.filter((message) => message.method === method);
  }

  async function answer(request: Message, result: unknown) {
    deliver({ jsonrpc: "2.0", id: request.id, result });
    await settle();
  }

  function click(element: unknown) {
    expect(element, "the element to click").toBeTruthy();
    (element as { click(): void }).click();
  }

  function type(selector: string, value: string) {
    const input = app.querySelector(selector) as unknown as { value: string; dispatchEvent(event: unknown): void };
    input.value = value;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  }

  /** Clicks the confirm step's Book button. */
  function submit() {
    click(app.querySelector("button.primary"));
  }

  /** Presses Enter in a field. */
  function enter(selector: string) {
    const input = app.querySelector(selector)!;
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  }

  const buttons = (selector = "button") => Array.from(app.querySelectorAll(selector));
  const button = (label: string) => buttons().find((element) => element.textContent?.trim() === label) ?? null;

  return { window, app, sent, timers, deliver, initialize, showResult, requests, answer, click, type, submit, enter, buttons, button, settle };
}

async function availability(args: Record<string, unknown> = {}) {
  const run = await checkAvailability.run(
    { slug: BUSINESS.slug, service_id: FADE_ID, date: "2026-12-15", end_date: "2026-12-17", ...args },
    fakeDeps(),
    { agentClient: null },
  );
  return run.result;
}

async function booking(start = OPEN_SLOTS[0].start) {
  const run = await bookAppointment.run(
    {
      slug: BUSINESS.slug,
      service_id: FADE_ID,
      start,
      customer_name: "Ana Ruiz",
      customer_contact: "ana@example.com",
      request_id: "req-12345678",
    },
    fakeDeps(),
    { agentClient: "test-assistant" },
  );
  return run.result;
}

describe("the slot picker's page", () => {
  it("is one self-contained page that loads nothing", () => {
    expect(SLOT_PICKER_HTML.startsWith("<!doctype html>")).toBe(true);
    expect(SLOT_PICKER_HTML).not.toMatch(/\s(src|href|action)=/i);
    expect(SLOT_PICKER_HTML).not.toMatch(/https?:\/\//);
    expect(SLOT_PICKER_HTML).not.toMatch(/@import|url\(/);
    expect(SLOT_PICKER_HTML.match(/<script/g)).toHaveLength(1);
    expect(SLOT_PICKER_HTML.match(/<style/g)).toHaveLength(1);
  });

  it("lets in only its own script and stylesheet, by hash, before either of them", () => {
    const hash = (text: string) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;
    const script = SLOT_PICKER_HTML.match(/<script>([\s\S]*?)<\/script>/)![1];
    const style = SLOT_PICKER_HTML.match(/<style>([\s\S]*?)<\/style>/)![1];
    expect(SLOT_PICKER_CSP).toContain("default-src 'none'");
    expect(SLOT_PICKER_CSP).toContain(`script-src ${hash(script)}`);
    expect(SLOT_PICKER_CSP).toContain(`style-src ${hash(style)}`);
    expect(SLOT_PICKER_CSP).toContain("connect-src 'none'");
    expect(SLOT_PICKER_CSP).toContain("form-action 'none'");
    expect(SLOT_PICKER_CSP).not.toMatch(/unsafe|\*/);
    const meta = SLOT_PICKER_HTML.indexOf('http-equiv="Content-Security-Policy"');
    expect(meta).toBeGreaterThan(0);
    expect(meta).toBeLessThan(SLOT_PICKER_HTML.indexOf("<style>"));
  });

  it("keeps the script self-contained: no imports, requires or compiler helpers", () => {
    expect(SLOT_PICKER_SCRIPT).not.toMatch(/\brequire\(|\bimport\b|__name|_object_spread|__vite|__vi_/);
    expect(() => new Function("window", SLOT_PICKER_SCRIPT)).not.toThrow();
  });

  it("points the two tools at the page, under the nested key and the older flat one", () => {
    expect(slotPickerToolMeta()).toEqual({ ui: { resourceUri: SLOT_PICKER_URI }, "ui/resourceUri": SLOT_PICKER_URI });
  });

  it("gives the page an address that changes with it", () => {
    const hash = createHash("sha256").update(SLOT_PICKER_HTML, "utf8").digest("hex").slice(0, 12);
    expect(SLOT_PICKER_URI).toBe(`ui://agent-storefront/slot-picker-${hash}.html`);
    expect(SLOT_PICKER_URI_TEMPLATE).toBe("ui://agent-storefront/slot-picker-{version}.html");
  });

  it("books with a button, not a form submission, which sandboxed frames may block", () => {
    expect(SLOT_PICKER_SCRIPT).not.toMatch(/el\("form"|createElement\("form"|type:\s*"submit"|addEventListener\("submit"/);
  });
});

describe("the slot picker in a host", () => {
  it("introduces itself to the host, then says it's ready", async () => {
    const page = launch();
    const [init] = page.requests("ui/initialize");
    expect(init.params).toMatchObject({
      protocolVersion: "2026-01-26",
      appInfo: { name: "agent-storefront-slot-picker" },
      appCapabilities: { availableDisplayModes: ["inline"] },
    });
    expect(page.requests("ui/notifications/initialized")).toHaveLength(0);
    await page.initialize();
    expect(page.requests("ui/notifications/initialized")).toHaveLength(1);
  });

  it("shows open times by day, in the business's time zone", async () => {
    const page = launch();
    await page.initialize();
    await page.showResult(await availability());

    expect(page.app.querySelector("h1")?.textContent).toBe("Skin fade");
    expect(page.app.textContent).toContain("Maria's Barbershop");
    expect(page.app.textContent).toContain("Chicago time");
    const days = Array.from(page.app.querySelectorAll("h2")).map((heading) => heading.textContent);
    expect(days).toEqual(["Tue, Dec 15", "Wed, Dec 16", "Thu, Dec 17"]);
    expect(page.app.textContent).toContain("No open times.");
    expect(page.buttons("button.slot").map((slot) => slot.textContent)).toEqual([
      "9:00 AM",
      "10:00 AM",
      "1:00 PM",
      "3:30 PM",
      "9:00 AM",
    ]);
  });

  it("offers the next open time when the days asked for have none", async () => {
    const page = launch();
    await page.initialize();
    await page.showResult(await availability({ date: "2026-12-16", end_date: "2026-12-16" }));
    expect(page.app.textContent).toContain("No open times on these days.");
    const next = page.buttons("button.slot");
    expect(next).toHaveLength(1);
    expect(next[0].textContent).toBe("Thursday, December 17, 9:00 AM");
  });

  it("books only after the user confirms the details with their name and contact", async () => {
    const page = launch();
    await page.initialize();
    await page.showResult(await availability());

    page.click(page.button("10:00 AM"));
    await page.settle();
    // The confirm step: what, where, when, how long, how much.
    expect(page.app.textContent).toContain("Confirm your booking");
    const summary = page.app.querySelector("dl")!.textContent!;
    expect(summary).toContain("Maria's Barbershop");
    expect(summary).toContain("Tuesday, December 15, 10:00 AM to 10:45 AM (Chicago time)");
    expect(summary).toContain("45 min");
    expect(summary).toContain("$35");
    expect(page.requests("tools/call")).toHaveLength(0);

    // Not without a name and a contact.
    page.submit();
    await page.settle();
    expect(page.app.querySelector('[role="alert"]')?.textContent).toBe("Enter your name.");
    page.type("#customer-name", "Ana Ruiz");
    page.submit();
    await page.settle();
    expect(page.app.querySelector('[role="alert"]')?.textContent).toBe("Enter your phone number or email.");
    expect(page.requests("tools/call")).toHaveLength(0);

    page.type("#customer-contact", "ana@example.com");
    page.submit();
    await page.settle();
    const [call] = page.requests("tools/call");
    expect(call.params).toEqual({
      name: "book_appointment",
      arguments: {
        slug: BUSINESS.slug,
        service_id: FADE_ID,
        start: OPEN_SLOTS[1].start,
        customer_name: "Ana Ruiz",
        customer_contact: "ana@example.com",
        request_id: expect.stringMatching(/^[\w-]{8,100}$/),
      },
    });
    expect(page.button("Booking…")).toBeTruthy();

    await page.answer(call, await booking(OPEN_SLOTS[1].start));
    expect(page.app.textContent).toContain("Booked");
    expect(page.app.textContent).toContain("7KQ4MZ2X");
    expect(page.app.textContent).toContain("Tuesday, December 15, 10:00 AM to 10:45 AM (Chicago time)");
    // The assistant hears about it in the chat, so it won't book it again.
    const [message] = page.requests("ui/message");
    expect(message.params).toEqual({
      role: "user",
      content: [
        {
          type: "text",
          text:
            "I just booked Skin fade at Maria's Barbershop for Tuesday, December 15 at 10:00 AM (Chicago time) " +
            "with the time picker, so that's done. Confirmation code: 7KQ4MZ2X.",
        },
      ],
    });
    expect(page.requests("ui/update-model-context")).toHaveLength(0);

    // The manage link opens through the host.
    page.click(page.button("See or cancel this booking"));
    await page.settle();
    expect(page.requests("ui/open-link")[0].params).toEqual({ url: expect.stringContaining("https://book.example/manage/") });
  });

  it("tells the assistant quietly when the host takes no chat messages", async () => {
    const page = launch();
    await page.initialize({ serverTools: {}, updateModelContext: {} });
    await page.showResult(await availability());
    page.click(page.button("9:00 AM"));
    await page.settle();
    page.type("#customer-name", "Ana Ruiz");
    page.type("#customer-contact", "ana@example.com");
    page.submit();
    await page.settle();
    await page.answer(page.requests("tools/call")[0], await booking());
    expect(page.requests("ui/message")).toHaveLength(0);
    const [update] = page.requests("ui/update-model-context");
    expect(update.params).toMatchObject({ structuredContent: { confirmation_code: "7KQ4MZ2X" } });
    const text = (update.params!.content as { text: string }[])[0].text;
    expect(text).toContain("The user booked Skin fade at Maria's Barbershop");
    expect(text).toContain("don't book it again. Confirmation code: 7KQ4MZ2X.");
    expect(text).toContain("Manage or cancel: https://book.example/manage/");
  });

  it("books with Enter in a field, as a form would", async () => {
    const page = launch();
    await page.initialize();
    await page.showResult(await availability());
    page.click(page.button("9:00 AM"));
    await page.settle();
    page.type("#customer-name", "Ana Ruiz");
    page.type("#customer-contact", "+1 512 555 0199");
    page.enter("#customer-contact");
    await page.settle();
    const [call] = page.requests("tools/call");
    expect(call.params).toMatchObject({ name: "book_appointment", arguments: { customer_contact: "+1 512 555 0199" } });
  });

  it("scrolls inside the height the host allows, instead of being cut off", async () => {
    const page = launch();
    await page.initialize(FULL_HOST, { locale: "en-US", containerDimensions: { width: 600, maxHeight: 480 } });
    const { style } = page.app as unknown as { style: { maxHeight: string; overflowY: string } };
    expect(style.maxHeight).toBe("480px");
    expect(style.overflowY).toBe("auto");
  });

  it("says where to look when the host never sends the result", async () => {
    const page = launch({ manualTimers: true });
    await page.initialize(FULL_HOST, { locale: "en-US", toolInfo: { tool: { name: "check_availability" } } });
    expect(page.app.textContent).toBe("Loading open times…");
    const wait = page.timers.find((timer) => timer.delay === 10000);
    expect(wait, "a 10-second wait").toBeTruthy();
    wait!.run();
    expect(page.app.textContent).toContain("your assistant's reply has the details");
    // A late result still shows.
    await page.showResult(await availability());
    expect(page.buttons("button.slot").length).toBeGreaterThan(0);
  });

  it("retries a booking with the same request_id, so it never books twice", async () => {
    const page = launch();
    await page.initialize();
    await page.showResult(await availability());
    page.click(page.button("9:00 AM"));
    await page.settle();
    page.type("#customer-name", "Ana Ruiz");
    page.type("#customer-contact", "ana@example.com");
    page.submit();
    await page.settle();
    const [first] = page.requests("tools/call");
    page.deliver({ jsonrpc: "2.0", id: first.id, error: { code: -32603, message: "Upstream timeout" } });
    await page.settle();
    expect(page.app.querySelector('[role="alert"]')?.textContent).toContain("Try again: you won't be booked twice.");

    page.submit();
    await page.settle();
    const [, second] = page.requests("tools/call");
    expect((second.params!.arguments as { request_id: string }).request_id).toBe(
      (first.params!.arguments as { request_id: string }).request_id,
    );
  });

  it("offers other times when the one picked was just taken", async () => {
    const page = launch();
    await page.initialize();
    await page.showResult(await availability());
    page.click(page.button("1:00 PM"));
    await page.settle();
    page.type("#customer-name", "Ana Ruiz");
    page.type("#customer-contact", "ana@example.com");
    page.submit();
    await page.settle();
    const [call] = page.requests("tools/call");
    const taken = await bookAppointment.run(
      {
        slug: BUSINESS.slug,
        service_id: FADE_ID,
        start: OPEN_SLOTS[2].start,
        customer_name: "Ana Ruiz",
        customer_contact: "ana@example.com",
        request_id: "req-taken-1",
      },
      fakeDeps({
        createBooking: async () => ({
          ok: false as const,
          error: "slot_taken" as const,
          message: "That time was just booked.",
          alternatives: [OPEN_SLOTS[3]],
        }),
      }),
      { agentClient: null },
    );
    expect(taken.result.isError).toBe(true);
    await page.answer(call, taken.result);

    expect(page.app.querySelector('[role="alert"]')?.textContent).toBe("That time was just taken. Pick another one.");
    expect(page.button("1:00 PM")).toBeNull();
    expect(page.button("3:30 PM")).toBeTruthy();
  });

  it("asks the assistant to book when the host can't call tools", async () => {
    const page = launch();
    await page.initialize({ message: {} });
    await page.showResult(await availability());
    expect(page.app.textContent).toContain("your assistant will confirm the details with you before booking");

    page.click(page.button("3:30 PM"));
    await page.settle();
    expect(page.requests("tools/call")).toHaveLength(0);
    expect(page.app.querySelector("input")).toBeNull();
    const [message] = page.requests("ui/message");
    expect(message.params).toEqual({
      role: "user",
      content: [
        {
          type: "text",
          text: `I'd like to book Skin fade at Maria's Barbershop on Tuesday, December 15 at 3:30 PM (${OPEN_SLOTS[3].start}).`,
        },
      ],
    });
    await page.answer(message, {});
    expect(page.app.textContent).toContain("Sent to your assistant");
  });

  it("shows a booking the assistant made", async () => {
    const page = launch();
    await page.initialize();
    page.deliver({ jsonrpc: "2.0", method: "ui/notifications/tool-input", params: { arguments: { slug: BUSINESS.slug } } });
    await page.showResult(await booking());
    expect(page.app.querySelector(".eyebrow")?.textContent).toBe("Booked");
    expect(page.app.textContent).toContain("Skin fade at Maria's Barbershop");
    expect(page.app.textContent).toContain("7KQ4MZ2X");
    // Only bookings made in the page are reported back: this one came from the assistant.
    expect(page.requests("ui/update-model-context")).toHaveLength(0);
    expect(page.requests("tools/call")).toHaveLength(0);
  });

  it("shows a tool's error message", async () => {
    const page = launch();
    await page.initialize();
    const run = await checkAvailability.run({ slug: "no-such-shop", service_id: FADE_ID, date: "2026-12-15" }, fakeDeps(), {
      agentClient: null,
    });
    await page.showResult(run.result);
    expect(page.app.querySelector('[role="alert"]')?.textContent).toContain("no-such-shop");
  });

  it("shows owner-written text as text, never as markup", async () => {
    const page = launch();
    await page.initialize();
    const result = await availability();
    const data = result.structuredContent as { business: { name: string }; service: { name: string } };
    data.business.name = '<img src=x onerror="alert(1)">Shop';
    data.service.name = "<script>alert(2)</script>";
    await page.showResult(result);
    expect(page.app.querySelector("img, script")).toBeNull();
    expect(page.app.textContent).toContain('<img src=x onerror="alert(1)">Shop');
    expect(page.app.querySelector("h1")?.textContent).toBe("<script>alert(2)</script>");
  });

  it("follows the host's theme and style variables, and nothing else", async () => {
    const page = launch();
    await page.initialize(FULL_HOST, {
      theme: "dark",
      styles: { variables: { "--color-text-primary": "#eeeeee", "not-a-variable": "red", "--x": "y".repeat(500) } },
    });
    const root = page.window.document.documentElement;
    expect(root.getAttribute("data-theme")).toBe("dark");
    expect(root.style.getPropertyValue("--color-text-primary")).toBe("#eeeeee");
    expect(root.getAttribute("style")).not.toContain("not-a-variable");
    expect(root.style.getPropertyValue("--x")).toBe("");

    page.deliver({ jsonrpc: "2.0", method: "ui/notifications/host-context-changed", params: { theme: "light" } });
    await page.settle();
    expect(root.getAttribute("data-theme")).toBe("light");
  });

  it("answers the host's teardown and ignores messages from anywhere else", async () => {
    const page = launch();
    await page.initialize();
    page.deliver({ jsonrpc: "2.0", id: 99, method: "ui/resource-teardown", params: {} });
    await page.settle();
    expect(page.sent.find((message) => message.id === 99)).toEqual({ jsonrpc: "2.0", id: 99, result: {} });

    page.window.dispatchEvent(
      new page.window.MessageEvent("message", {
        data: { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: await booking() },
        source: null,
      }),
    );
    await page.settle();
    expect(page.app.textContent).not.toContain("7KQ4MZ2X");
  });
});
