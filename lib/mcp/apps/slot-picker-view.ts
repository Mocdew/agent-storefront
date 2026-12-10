// The slot picker's browser code: an MCP App (the io.modelcontextprotocol/ui
// extension) that hosts such as Claude render in a sandboxed iframe next to a
// check_availability or book_appointment result.
//
// It is serialized with Function.prototype.toString() into the app's HTML
// (slot-picker.ts), so it must stay self-contained: no imports, and nothing
// from outside this function. It reaches the page only through `win`, and the
// host only through `host` (window.parent). It uses plain syntax (no object
// spread, no class fields) so no compiler needs a helper function for it, and
// the tests run the serialized text, not this module.
//
// What it does:
//   * check_availability result: open times grouped by day. Picking one opens
//     a confirm step showing the business, service, time and price, with the
//     customer's name and phone or email. Only the "Book" button there books
//     (a button, not a form submission, which sandboxed frames may block),
//     through the host (tools/call book_appointment, with a request_id that
//     makes a retry safe), then it tells the conversation what was booked.
//     Where the host can't call tools, it asks the assistant to book instead.
//   * book_appointment result: the booking card (code, time, manage link).
//   * Errors: the tool's own message.
// Owner-written text only ever reaches the page as textContent.

export function slotPickerView(win: Window, host: Window): void {
  "use strict";

  type Slot = { start: string; end: string };
  type Service = { service_id: string; name: string; duration_min: number; price: string | null };
  type Availability = {
    business: { slug: string; name: string };
    service: Service;
    timezone: string;
    today: string;
    date: string;
    end_date: string;
    slots: Slot[];
    total: number;
    truncated: boolean;
    next_available: Slot | null;
    confirmation: "instant" | "owner_approval";
  };
  type Booking = {
    status: "confirmed" | "pending";
    confirmation_code: string;
    business: { slug: string; name: string; address: string | null; phone: string | null };
    service: Service;
    start: string;
    end: string;
    timezone: string;
    manage_url: string | null;
    cancellation_policy: string;
  };
  type ToolProblem = { error: string; message: string; next_step?: string; alternatives?: Slot[] };
  type ToolResult = { content?: { type: string; text?: string }[]; structuredContent?: unknown; isError?: boolean };
  type Phase = "waiting" | "slots" | "confirm" | "booked" | "problem" | "cancelled";

  const doc = win.document;
  const app = doc.getElementById("app") as HTMLElement;
  const PROTOCOL_VERSION = "2026-01-26";
  const APP_INFO = { name: "agent-storefront-slot-picker", version: "1.0.0" };
  // Hosts may ask the user to approve a call first, so wait a good while.
  const CALL_TIMEOUT_MS = 120000;
  const SLOTS_SHOWN_PER_DAY = 12;

  const state = {
    phase: "waiting" as Phase,
    availability: null as Availability | null,
    booking: null as Booking | null,
    problem: null as ToolProblem | null,
    /** The tool call's own arguments (ui/notifications/tool-input). */
    input: {} as Record<string, unknown>,
    selected: null as Slot | null,
    notice: "",
    formError: "",
    busy: false,
    name: "",
    contact: "",
    requestId: "",
    demo: false,
    expanded: {} as Record<string, boolean>,
    locale: undefined as string | undefined,
    /** The tool this view belongs to, from the host context (toolInfo). */
    toolName: "",
    /** True once the result has taken a while: some hosts never send it to the view. */
    slow: false,
    can: { callTools: false, message: false, openLinks: false, modelContext: false },
  };

  // ---- JSON-RPC with the host, over postMessage --------------------------

  let lastId = 0;
  const pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void; timer: number }>();

  function post(message: object): void {
    host.postMessage(message, "*");
  }

  function request(method: string, params: object): Promise<unknown> {
    lastId += 1;
    const id = lastId;
    return new Promise((resolve, reject) => {
      const timer = win.setTimeout(() => {
        pending.delete(id);
        reject(new Error("timeout"));
      }, CALL_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      post({ jsonrpc: "2.0", id, method, params });
    });
  }

  function notify(method: string, params: object): void {
    post({ jsonrpc: "2.0", method, params });
  }

  win.addEventListener("message", (event: MessageEvent) => {
    if (event.source !== host) return;
    const message = event.data;
    if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") return;
    if (typeof message.method === "string") {
      if (message.id !== undefined && message.id !== null) answerHost(message.id, message.method);
      else onNotification(message.method, message.params || {});
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    win.clearTimeout(entry.timer);
    if (message.error) entry.reject(new Error(String(message.error.message || "The host refused the request.")));
    else entry.resolve(message.result);
  });

  function answerHost(id: string | number, method: string): void {
    if (method === "ui/resource-teardown" || method === "ping") {
      post({ jsonrpc: "2.0", id, result: {} });
    } else {
      post({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
    }
  }

  function onNotification(method: string, params: Record<string, unknown>): void {
    if (method === "ui/notifications/tool-input") {
      state.input = (params.arguments as Record<string, unknown>) || {};
    } else if (method === "ui/notifications/tool-result") {
      showResult(params as ToolResult);
    } else if (method === "ui/notifications/tool-cancelled") {
      if (state.phase === "waiting") {
        state.phase = "cancelled";
        render();
      }
    } else if (method === "ui/notifications/host-context-changed") {
      applyHostContext(params);
      render();
    }
  }

  // ---- The host: what it can do, and how it looks --------------------------

  function applyHostContext(context: Record<string, unknown>): void {
    const root = doc.documentElement;
    if (context.theme === "dark" || context.theme === "light") {
      root.setAttribute("data-theme", context.theme);
    }
    const styles = context.styles as { variables?: Record<string, unknown> } | undefined;
    const variables = styles && styles.variables;
    if (variables && typeof variables === "object") {
      for (const name of Object.keys(variables)) {
        const value = variables[name];
        if (/^--[a-zA-Z0-9-]+$/.test(name) && typeof value === "string" && value.length < 200) {
          root.style.setProperty(name, value);
        }
      }
    }
    // Hosts cap an inline view's height and clip the rest, so scroll inside it instead.
    const box = context.containerDimensions as { maxHeight?: unknown } | undefined;
    if (box && typeof box.maxHeight === "number" && box.maxHeight > 0) {
      app.style.maxHeight = `${Math.floor(box.maxHeight)}px`;
      app.style.overflowY = "auto";
    }
    const toolInfo = context.toolInfo as { tool?: { name?: unknown } } | undefined;
    if (toolInfo && toolInfo.tool && typeof toolInfo.tool.name === "string") {
      state.toolName = toolInfo.tool.name;
    }
    if (typeof context.locale === "string" && context.locale.length < 40) {
      state.locale = context.locale;
    }
  }

  function start(): void {
    render();
    request("ui/initialize", {
      protocolVersion: PROTOCOL_VERSION,
      appInfo: APP_INFO,
      appCapabilities: { availableDisplayModes: ["inline"] },
    }).then(
      (result) => {
        const answer = (result || {}) as { hostCapabilities?: Record<string, unknown>; hostContext?: Record<string, unknown> };
        const can = answer.hostCapabilities || {};
        state.can = {
          callTools: Boolean(can.serverTools),
          message: Boolean(can.message),
          openLinks: Boolean(can.openLinks),
          modelContext: Boolean(can.updateModelContext),
        };
        if (answer.hostContext) applyHostContext(answer.hostContext);
        ready();
      },
      // A host that refuses still sends the result: show it, without the extras.
      ready,
    );
  }

  function ready(): void {
    notify("ui/notifications/initialized", {});
    render();
    win.setTimeout(() => {
      if (state.phase !== "waiting") return;
      state.slow = true;
      render();
    }, 10000);
  }

  // ---- Results ---------------------------------------------------------------

  function textOf(result: ToolResult): string {
    return (result.content || [])
      .map((block) => (block && block.type === "text" && typeof block.text === "string" ? block.text : ""))
      .join("\n");
  }

  function showResult(result: ToolResult): void {
    const data = (result.structuredContent || {}) as Record<string, unknown>;
    if (result.isError) {
      state.problem = {
        error: String(data.error || "error"),
        message: String(data.message || textOf(result) || "Something went wrong."),
        alternatives: Array.isArray(data.alternatives) ? (data.alternatives as Slot[]) : [],
      };
      state.phase = "problem";
    } else if (Array.isArray(data.slots) && data.business && data.service) {
      state.availability = data as unknown as Availability;
      state.phase = "slots";
    } else if (typeof data.confirmation_code === "string") {
      state.booking = data as unknown as Booking;
      state.demo = textOf(result).indexOf("DEMO BUSINESS") === 0;
      state.phase = "booked";
    } else {
      state.problem = { error: "unknown", message: textOf(result) || "Nothing to show." };
      state.phase = "problem";
    }
    render();
  }

  // ---- Formatting: every time is shown in the business's own time zone --------

  function format(iso: string, zone: string, options: Intl.DateTimeFormatOptions): string {
    const settings = Object.assign({ timeZone: zone }, options);
    try {
      return new Intl.DateTimeFormat(state.locale, settings).format(new Date(iso));
    } catch {
      return new Intl.DateTimeFormat("en-US", settings).format(new Date(iso));
    }
  }

  function clock(iso: string, zone: string): string {
    return format(iso, zone, { hour: "numeric", minute: "2-digit" });
  }

  /** "Sat, Dec 12" (in en-US) for a local date, YYYY-MM-DD. */
  function dayLabel(date: string): string {
    return format(`${date}T12:00:00Z`, "UTC", { weekday: "short", day: "numeric", month: "short" });
  }

  function longDay(iso: string, zone: string): string {
    return format(iso, zone, { weekday: "long", day: "numeric", month: "long" });
  }

  function duration(minutes: number): string {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (!hours) return `${rest} min`;
    return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
  }

  /** "America/Chicago" -> "Chicago time". */
  function zoneLabel(zone: string): string {
    const city = zone.split("/").pop() || zone;
    return `${city.replace(/_/g, " ")} time`;
  }

  function nextDay(date: string): string {
    const next = new Date(`${date}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString().slice(0, 10);
  }

  function newRequestId(): string {
    const cryptoApi = win.crypto;
    if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
    if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      cryptoApi.getRandomValues(bytes);
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    }
    return `picker-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }

  // ---- DOM ---------------------------------------------------------------------

  type Child = Node | string | null | false | undefined;

  function el(tag: string, attrs: Record<string, string | boolean | null | undefined>, children?: Child[]): HTMLElement {
    const node = doc.createElement(tag);
    for (const name of Object.keys(attrs)) {
      const value = attrs[name];
      if (value === true) node.setAttribute(name, "");
      else if (typeof value === "string") node.setAttribute(name, value);
    }
    for (const child of children || []) {
      if (child === null || child === false || child === undefined) continue;
      node.append(typeof child === "string" ? doc.createTextNode(child) : child);
    }
    return node;
  }

  function button(label: string, onClick: () => void, attrs?: Record<string, string | boolean | null | undefined>): HTMLElement {
    const node = el("button", Object.assign({ type: "button" }, attrs || {}), [label]);
    node.addEventListener("click", onClick);
    return node;
  }

  let shownPhase: Phase = "waiting";

  function render(): void {
    const view =
      state.phase === "slots"
        ? slotsView()
        : state.phase === "confirm"
          ? confirmView()
          : state.phase === "booked"
            ? bookedView()
            : state.phase === "problem"
              ? problemView()
              : state.phase === "cancelled"
                ? el("p", { class: "muted" }, ["This request was cancelled."])
                : el("p", { class: "muted", role: "status" }, [
                    state.slow
                      ? "Still waiting. If nothing shows up here, your assistant's reply has the details."
                      : state.toolName === "book_appointment"
                        ? "Booking…"
                        : state.toolName === "check_availability"
                          ? "Loading open times…"
                          : "Loading…",
                  ]);
    app.replaceChildren(view);
    app.setAttribute("aria-busy", state.phase === "waiting" ? "true" : "false");
    if (state.phase !== shownPhase) {
      shownPhase = state.phase;
      app.scrollTop = 0;
    }
    reportSize();
  }

  let lastHeight = 0;
  const Observer = (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  if (typeof Observer === "function") new Observer(() => reportSize()).observe(doc.body);
  function reportSize(): void {
    win.requestAnimationFrame(() => {
      const height = Math.ceil(doc.documentElement.getBoundingClientRect().height);
      if (height && height !== lastHeight) {
        lastHeight = height;
        notify("ui/notifications/size-changed", { height });
      }
    });
  }

  // ---- Views -----------------------------------------------------------------

  function header(availability: Availability): HTMLElement {
    const service = availability.service;
    const facts = [duration(service.duration_min), service.price].filter(Boolean).join(" · ");
    return el("header", {}, [
      el("p", { class: "eyebrow" }, [availability.business.name]),
      el("h1", {}, [service.name]),
      el("p", { class: "muted" }, [`${facts} · ${zoneLabel(availability.timezone)}`]),
    ]);
  }

  function slotButton(slot: Slot, zone: string, label?: string): HTMLElement {
    const chosen = Boolean(state.selected && state.selected.start === slot.start);
    return button(label || clock(slot.start, zone), () => choose(slot), {
      class: "slot",
      "aria-pressed": chosen ? "true" : "false",
      "data-start": slot.start,
    });
  }

  function slotsView(): HTMLElement {
    const availability = state.availability as Availability;
    const zone = availability.timezone;
    const parts: Child[] = [header(availability)];
    if (state.notice) parts.push(el("p", { class: "notice", role: "alert" }, [state.notice]));

    if (availability.slots.length === 0) {
      parts.push(el("p", {}, ["No open times on these days."]));
      const next = availability.next_available;
      if (next) {
        parts.push(
          el("div", { class: "next" }, [
            el("span", { class: "muted" }, ["The next open time:"]),
            slotButton(next, zone, `${longDay(next.start, zone)}, ${clock(next.start, zone)}`),
          ]),
        );
      }
    } else {
      const from = availability.date < availability.today ? availability.today : availability.date;
      for (let day = from, guard = 0; day <= availability.end_date && guard < 8; day = nextDay(day), guard++) {
        const slots = availability.slots.filter((slot) => slot.start.slice(0, 10) === day);
        const id = `day-${day}`;
        const section = el("section", { "aria-labelledby": id }, [el("h2", { id }, [dayLabel(day)])]);
        if (slots.length === 0) {
          section.append(el("p", { class: "muted small" }, ["No open times."]));
        } else {
          const showAll = state.expanded[day] || slots.length <= SLOTS_SHOWN_PER_DAY + 2;
          const shown = showAll ? slots : slots.slice(0, SLOTS_SHOWN_PER_DAY);
          section.append(el("div", { class: "grid" }, shown.map((slot) => slotButton(slot, zone))));
          if (!showAll) {
            section.append(
              button(`Show all ${slots.length} times`, () => {
                state.expanded[day] = true;
                render();
              }, { class: "link" }),
            );
          }
        }
        parts.push(section);
      }
      if (availability.truncated) {
        parts.push(el("p", { class: "muted small" }, [`Showing the first ${availability.slots.length} of ${availability.total} open times.`]));
      }
    }
    parts.push(
      el("p", { class: "muted small" }, [
        state.can.callTools || !state.can.message
          ? "Pick a time to book it. You'll confirm the details first."
          : "Pick a time, and your assistant will confirm the details with you before booking.",
      ]),
    );
    return el("div", { class: "stack" }, parts);
  }

  function choose(slot: Slot): void {
    state.selected = slot;
    state.notice = "";
    state.formError = "";
    state.requestId = newRequestId(); // one per chosen time: a retry of it never books twice
    if (state.can.callTools) {
      state.phase = "confirm";
      render();
      const first = app.querySelector("input");
      if (first) (first as HTMLInputElement).focus();
    } else if (state.can.message) {
      askAssistant();
    } else {
      state.notice = `Tell your assistant you'd like ${clock(slot.start, (state.availability as Availability).timezone)}.`;
      render();
    }
  }

  /** Hands the booking to the assistant, which confirms the details with the user before booking. */
  function askAssistant(): void {
    const availability = state.availability as Availability;
    const slot = state.selected as Slot;
    const zone = availability.timezone;
    const text =
      `I'd like to book ${availability.service.name} at ${availability.business.name} on ` +
      `${longDay(slot.start, zone)} at ${clock(slot.start, zone)} (${slot.start}).`;
    request("ui/message", { role: "user", content: [{ type: "text", text }] }).then(
      () => {
        state.notice = "Sent to your assistant: it will confirm the details with you.";
        state.phase = "slots";
        render();
      },
      () => {
        state.notice = `Tell your assistant you'd like ${clock(slot.start, zone)}.`;
        state.phase = "slots";
        render();
      },
    );
  }

  function field(id: string, label: string, value: string, attrs: Record<string, string>, onInput: (value: string) => void): HTMLElement {
    const input = el("input", Object.assign({ id, name: id, value, required: true, maxlength: "200" }, attrs)) as HTMLInputElement;
    input.addEventListener("input", () => onInput(input.value));
    return el("div", { class: "field" }, [el("label", { for: id }, [label]), input]);
  }

  function confirmView(): HTMLElement {
    const availability = state.availability as Availability;
    const slot = state.selected as Slot;
    const zone = availability.timezone;
    const service = availability.service;
    const when = `${longDay(slot.start, zone)}, ${clock(slot.start, zone)} to ${clock(slot.end, zone)}`;

    const form = el("div", { class: "form", role: "group", "aria-label": "Your details" }, [
      field("customer-name", "Your name", state.name, { autocomplete: "name" }, (value) => {
        state.name = value;
      }),
      field("customer-contact", "Phone or email", state.contact, { autocomplete: "email" }, (value) => {
        state.contact = value;
      }),
      state.formError ? el("p", { class: "notice", role: "alert" }, [state.formError]) : null,
      el("p", { class: "muted small" }, [
        `${availability.business.name} gets your name and contact with the booking. Free to cancel until it starts.`,
      ]),
      el("div", { class: "actions" }, [
        button(state.busy ? "Booking…" : `Book ${clock(slot.start, zone)}`, book, { class: "primary", disabled: state.busy }),
        button("Back", () => {
          state.phase = "slots";
          render();
        }, { class: "secondary", disabled: state.busy }),
      ]),
      state.can.message && !state.busy
        ? button("Ask my assistant to book it instead", askAssistant, { class: "link" })
        : null,
    ]);
    // Enter in a field books too, as it would in a form.
    form.addEventListener("keydown", (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key === "Enter" && target && target.tagName === "INPUT") {
        event.preventDefault();
        book();
      }
    });

    return el("div", { class: "stack" }, [
      el("header", {}, [el("p", { class: "eyebrow" }, ["Confirm your booking"]), el("h1", {}, [service.name])]),
      el("dl", { class: "summary" }, [
        el("dt", {}, ["Where"]),
        el("dd", {}, [availability.business.name]),
        el("dt", {}, ["When"]),
        el("dd", {}, [`${when} (${zoneLabel(zone)})`]),
        el("dt", {}, ["Length"]),
        el("dd", {}, [duration(service.duration_min)]),
        service.price ? el("dt", {}, ["Price"]) : null,
        service.price ? el("dd", {}, [service.price]) : null,
      ]),
      availability.confirmation === "owner_approval"
        ? el("p", { class: "muted small" }, ["The business confirms each booking by hand; it isn't final until then."])
        : null,
      form,
    ]);
  }

  function book(): void {
    if (state.busy) return;
    const name = state.name.trim();
    const contact = state.contact.trim();
    if (!name || contact.length < 3) {
      state.formError = !name ? "Enter your name." : "Enter your phone number or email.";
      render();
      return;
    }
    const availability = state.availability as Availability;
    const slot = state.selected as Slot;
    state.busy = true;
    state.formError = "";
    render();
    request("tools/call", {
      name: "book_appointment",
      arguments: {
        slug: availability.business.slug,
        service_id: availability.service.service_id,
        start: slot.start,
        customer_name: name,
        customer_contact: contact,
        request_id: state.requestId,
      },
    }).then(
      (result) => {
        state.busy = false;
        const answer = (result || {}) as ToolResult;
        const data = (answer.structuredContent || {}) as Record<string, unknown>;
        if (!answer.isError && typeof data.confirmation_code === "string") {
          state.booking = data as unknown as Booking;
          state.demo = textOf(answer).indexOf("DEMO BUSINESS") === 0;
          state.phase = "booked";
          render();
          tellConversation(state.booking);
          return;
        }
        if (data.error === "slot_taken") {
          // Offer the nearest open times instead of the one that's gone.
          const gone = slot.start;
          const alternatives = Array.isArray(data.alternatives) ? (data.alternatives as Slot[]) : [];
          availability.slots = availability.slots
            .filter((open) => open.start !== gone)
            .concat(alternatives.filter((alt) => !availability.slots.some((open) => open.start === alt.start)))
            .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
          state.selected = null;
          state.phase = "slots";
          state.notice = "That time was just taken. Pick another one.";
          render();
          return;
        }
        state.formError = String(data.message || textOf(answer) || "That didn't work.") + " Nothing was booked.";
        render();
      },
      () => {
        state.busy = false;
        state.formError = "The booking service didn't answer. Try again: you won't be booked twice.";
        render();
      },
    );
  }

  /** After a booking made here, the assistant hears about it, so it doesn't book it again. */
  function tellConversation(booking: Booking): void {
    const zone = booking.timezone;
    const what =
      `${booking.service.name} at ${booking.business.name} for ${longDay(booking.start, zone)} at ` +
      `${clock(booking.start, zone)} (${zoneLabel(zone)})`;
    const code = `Confirmation code: ${booking.confirmation_code}.`;
    const pending = booking.status === "pending" ? " The business still has to confirm it." : "";
    if (state.can.message) {
      // A chat message reaches the assistant for sure, and leaves a record in
      // the conversation. (A model-context update may not reach it everywhere.)
      const text = `I just booked ${what} with the time picker, so that's done. ${code}${pending}`;
      request("ui/message", { role: "user", content: [{ type: "text", text }] }).catch(() => {});
    } else {
      // Quietly, for the assistant's next turn. (Tried even when the host
      // doesn't list it; one that can't simply answers with an error.)
      const text =
        `The user booked ${what} in the time picker, so it is already booked: don't book it again. ` +
        `${code}${pending}${booking.manage_url ? ` Manage or cancel: ${booking.manage_url}` : ""}`;
      request("ui/update-model-context", { content: [{ type: "text", text }], structuredContent: booking }).catch(() => {});
    }
  }

  function bookedView(): HTMLElement {
    const booking = state.booking as Booking;
    const zone = booking.timezone;
    const confirmed = booking.status === "confirmed";
    const manage = booking.manage_url;
    return el("div", { class: "stack" }, [
      el("header", {}, [
        el("p", { class: confirmed ? "eyebrow ok" : "eyebrow" }, [confirmed ? "Booked" : "Requested"]),
        el("h1", {}, [`${booking.service.name} at ${booking.business.name}`]),
        el("p", {}, [`${longDay(booking.start, zone)}, ${clock(booking.start, zone)} to ${clock(booking.end, zone)} (${zoneLabel(zone)})`]),
      ]),
      state.demo ? el("p", { class: "notice" }, ["Practice booking at a demo business: nobody will contact you."]) : null,
      confirmed ? null : el("p", { class: "muted small" }, ["The business confirms each booking by hand; it isn't final until then."]),
      el("div", { class: "code" }, [el("span", { class: "muted small" }, ["Confirmation code"]), el("strong", {}, [booking.confirmation_code])]),
      manage && state.can.openLinks
        ? button("See or cancel this booking", () => {
            request("ui/open-link", { url: manage }).catch(() => {});
          }, { class: "secondary" })
        : manage
          ? el("p", { class: "small" }, ["See or cancel it at ", el("span", { class: "url" }, [manage])])
          : null,
      el("p", { class: "muted small" }, [
        manage
          ? "Free to cancel any time before it starts, with that link."
          : `Free to cancel any time before it starts: ask your assistant, or contact ${booking.business.name}.`,
      ]),
    ]);
  }

  function problemView(): HTMLElement {
    const problem = state.problem as ToolProblem;
    const parts: Child[] = [el("p", { class: "notice", role: "alert" }, [problem.message])];
    const alternatives = problem.alternatives || [];
    if (alternatives.length && state.can.message) {
      parts.push(el("p", { class: "muted small" }, ["Nearest open times:"]));
      parts.push(
        el(
          "div",
          { class: "grid" },
          alternatives.map((slot) =>
            button(slot.start.slice(11, 16), () => {
              const text = `I'd like ${slot.start.slice(11, 16)} on ${slot.start.slice(0, 10)} instead (${slot.start}).`;
              request("ui/message", { role: "user", content: [{ type: "text", text }] }).catch(() => {});
            }, { class: "slot" }),
          ),
        ),
      );
    }
    return el("div", { class: "stack" }, parts);
  }

  start();
}
