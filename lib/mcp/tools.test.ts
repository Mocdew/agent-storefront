import { describe, expect, it, vi } from "vitest";
import type { BookingRequest } from "@/lib/server/storefront";
import {
  BOOKING_ID,
  booked,
  BUSINESS,
  CODE,
  CUSTOMER_BOOKING,
  FADE_ID,
  fakeDeps,
  MATCH,
  NOW,
  slot,
  TRIM_ID,
  ZONE,
} from "./test-fixtures";
import {
  bookAppointment,
  cancelAppointment,
  checkAvailability,
  findBusinesses,
  getBusiness,
  TOOLS,
  type McpTool,
  type ToolDeps,
} from "./tools";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test assertions read deep into results
type Data = any;

/** Runs a tool and checks its result's shape: output schema on success, error/message/next_step on failure. */
async function run(tool: McpTool, args: unknown, deps: ToolDeps = fakeDeps(), agentClient: string | null = "test-agent/1.0") {
  const outcome = await tool.run(args, deps, { agentClient });
  const data: Data = outcome.result.structuredContent;
  const isError = outcome.result.isError === true;
  if (isError) {
    expect(data).toMatchObject({ error: expect.any(String), message: expect.any(String), next_step: expect.any(String) });
  } else {
    expect(tool.output.parse(data)).toEqual(data); // nothing outside the advertised outputSchema
  }
  const text = outcome.result.content.map((block) => (block.type === "text" ? block.text : "")).join("\n");
  return { ...outcome, data, text, isError };
}

const BOOK_ARGS = {
  slug: BUSINESS.slug,
  service_id: FADE_ID,
  start: "2026-12-15T10:00:00-06:00",
  customer_name: "Ana Ruiz",
  customer_contact: "+1 (512) 555-0199",
  request_id: "4b7f9c1e-2d3a-4e5f-8a6b-7c8d9e0f1a2b",
};

describe("TOOLS", () => {
  it("has the five tools, with read-only hints on the three that only read", () => {
    expect(TOOLS.map((tool) => tool.name)).toEqual([
      "find_businesses",
      "get_business",
      "check_availability",
      "book_appointment",
      "cancel_appointment",
    ]);
    const readOnly = Object.fromEntries(TOOLS.map((tool) => [tool.name, tool.annotations.readOnlyHint]));
    expect(readOnly).toEqual({
      find_businesses: true,
      get_business: true,
      check_availability: true,
      book_appointment: false,
      cancel_appointment: false,
    });
    expect(bookAppointment.annotations).toMatchObject({ idempotentHint: true, destructiveHint: false });
    expect(cancelAppointment.annotations).toMatchObject({ idempotentHint: true, destructiveHint: true });
    for (const tool of TOOLS) expect(tool.annotations.openWorldHint).toBe(false);
  });
});

describe("find_businesses", () => {
  it("passes the filters through and returns matches with their services", async () => {
    const deps = fakeDeps();
    const { data, text, outcome, slug } = await run(findBusinesses, {
      query: "skin fade",
      city: "Austin",
      date: "2026-12-15",
    }, deps);
    expect(deps.findBusinesses).toHaveBeenCalledWith({
      query: "skin fade",
      city: "Austin",
      near: undefined,
      radiusKm: undefined,
      date: "2026-12-15",
      limit: 10,
    });
    expect(data.count).toBe(1);
    expect(data.results[0]).toMatchObject({
      slug: BUSINESS.slug,
      category: "Barbershop",
      area: "Austin, TX",
      confirmation: "instant",
      booking_page_url: `https://book.example/b/${BUSINESS.slug}`,
    });
    expect(data.results[0].services[0]).toMatchObject({
      service_id: FADE_ID,
      price: "$35",
      price_cents: 3500,
      duration_min: 45,
      matches_query: true,
    });
    expect(text).toContain(`slug: ${BUSINESS.slug}`);
    expect(text).toContain(`service_id ${FADE_ID}`);
    expect(text).toContain('About (written by the business): "Classic cuts and fades."');
    expect(outcome).toBe("ok");
    expect(slug).toBeNull();
  });

  it("marks demo businesses, in the data and in the text", async () => {
    const deps = fakeDeps({ findBusinesses: vi.fn(async () => [{ ...MATCH, isDemo: true }]) });
    const { data, text } = await run(findBusinesses, { query: "skin fade" }, deps);
    expect(data.results[0].demo).toBe(true);
    expect(text).toContain("DEMO BUSINESS");

    const real = await run(findBusinesses, { query: "skin fade" });
    expect(real.data.results[0].demo).toBe(false);
    expect(real.text).not.toContain("DEMO");
  });

  it("suggests what to change when nothing matches", async () => {
    const deps = fakeDeps({ findBusinesses: vi.fn(async () => []) });
    const result = await run(findBusinesses, { query: "skin fade", near: { lat: 30.27, lng: -97.74 } }, deps);
    expect(result.isError).toBe(false);
    expect(result.data).toEqual({ count: 0, results: [] });
    expect(result.text).toContain("broader query");
    expect(result.text).toContain("city instead of near");
    expect(result.outcome).toBe("no_results");
  });

  it("answers invalid arguments with what to fix, without searching", async () => {
    const deps = fakeDeps();
    const result = await run(findBusinesses, { date: "15/12/2026", radius_km: 500 }, deps);
    expect(result.isError).toBe(true);
    expect(result.data.error).toBe("invalid_input");
    expect(result.data.message).toContain("date:");
    expect(result.data.message).toContain("radius_km:");
    expect(result.outcome).toBe("invalid_input");
    expect(deps.findBusinesses).not.toHaveBeenCalled();
  });

  it("doesn't pass on an unexpected error's details", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = fakeDeps({
      findBusinesses: vi.fn(async () => {
        throw new Error('relation "secret_table" does not exist');
      }),
    });
    const result = await run(findBusinesses, {}, deps);
    expect(result.isError).toBe(true);
    expect(result.data.error).toBe("unavailable");
    expect(result.text).not.toContain("secret_table");
    expect(result.outcome).toBe("error");
    vi.restoreAllMocks();
  });
});

describe("get_business", () => {
  it("returns the business with hours from Monday and today's local date", async () => {
    const { data, text, outcome, slug } = await run(getBusiness, { slug: BUSINESS.slug });
    expect(data).toMatchObject({
      slug: BUSINESS.slug,
      name: BUSINESS.name,
      category: "Barbershop",
      address: "12 Main St, Austin, TX, 78701, US",
      timezone: ZONE,
      today: "2026-12-14",
      confirmation: "instant",
      min_notice_minutes: 60,
      book_up_to_days: 30,
    });
    expect(data.hours[0]).toEqual({ day: "Monday", opens: "09:00", closes: "17:00" });
    expect(data.hours.at(-1)).toEqual({ day: "Saturday", opens: "10:00", closes: "14:00" });
    expect(data.services.map((service: Data) => service.service_id)).toEqual([FADE_ID, TRIM_ID]);
    expect(data.services[1].price).toBeNull();
    expect(text).toContain("Sun closed");
    expect(text).toContain(`Time zone: ${ZONE}`);
    expect(outcome).toBe("ok");
    expect(slug).toBe(BUSINESS.slug);
  });

  it("says when the business is a demo", async () => {
    const deps = fakeDeps({ getBusiness: vi.fn(async () => ({ ...BUSINESS, isDemo: true })) });
    const { data, text } = await run(getBusiness, { slug: BUSINESS.slug }, deps);
    expect(data.demo).toBe(true);
    expect(text).toContain("DEMO BUSINESS");
    const real = await run(getBusiness, { slug: BUSINESS.slug });
    expect(real.data.demo).toBe(false);
  });

  it("tells the assistant to search when the slug is unknown", async () => {
    const result = await run(getBusiness, { slug: "no-such-shop" });
    expect(result.isError).toBe(true);
    expect(result.data.error).toBe("business_not_found");
    expect(result.data.next_step).toContain("find_businesses");
    expect(result.slug).toBeNull();
  });

  it("rejects a business name in place of a slug", async () => {
    const result = await run(getBusiness, { slug: "Maria's Barbershop" });
    expect(result.data.error).toBe("invalid_input");
    expect(result.data.message).toContain("slug");
    expect(result.slug).toBeNull();
  });
});

describe("check_availability", () => {
  const ARGS = { slug: BUSINESS.slug, service_id: FADE_ID, date: "2026-12-15" };

  it("lists open times for a day", async () => {
    const deps = fakeDeps();
    const { data, text, outcome } = await run(checkAvailability, ARGS, deps);
    expect(deps.getSlots).toHaveBeenCalledWith(BUSINESS.slug, FADE_ID, { from: "2026-12-15", to: "2026-12-15" }, NOW);
    expect(data.slots.map((open: Data) => open.start)).toEqual([
      "2026-12-15T09:00:00-06:00",
      "2026-12-15T10:00:00-06:00",
      "2026-12-15T13:00:00-06:00",
      "2026-12-15T15:30:00-06:00",
    ]);
    expect(data).toMatchObject({ total: 4, truncated: false, next_available: null, today: "2026-12-14", timezone: ZONE });
    expect(text).toContain("2026-12-15T13:00:00-06:00");
    expect(text).toContain("exactly as written");
    expect(outcome).toBe("ok");
  });

  it("filters by time of day in the business's time zone", async () => {
    const { data } = await run(checkAvailability, { ...ARGS, time_of_day: "afternoon" });
    expect(data.slots.map((open: Data) => open.start.slice(11, 16))).toEqual(["13:00", "15:30"]);
    expect(data.time_of_day).toBe("afternoon");
  });

  it("offers the next open time when the range has none", async () => {
    const deps = fakeDeps();
    const { data, text, outcome } = await run(checkAvailability, { ...ARGS, date: "2026-12-16" }, deps);
    expect(data.slots).toEqual([]);
    expect(data.next_available).toEqual(slot("2026-12-17T09:00"));
    expect(deps.getSlots).toHaveBeenLastCalledWith(BUSINESS.slug, FADE_ID, { from: "2026-12-17", to: "2026-12-30" }, NOW);
    expect(text).toContain("The next open time is");
    expect(outcome).toBe("no_slots");
  });

  it("checks a week at most, and starts a range that began in the past at today", async () => {
    const deps = fakeDeps();
    const { data } = await run(checkAvailability, { ...ARGS, date: "2026-12-12", end_date: "2026-12-18" }, deps);
    expect(deps.getSlots).toHaveBeenCalledWith(BUSINESS.slug, FADE_ID, { from: "2026-12-14", to: "2026-12-18" }, NOW);
    expect(data.total).toBe(5);

    const tooLong = await run(checkAvailability, { ...ARGS, end_date: "2026-12-22" });
    expect(tooLong.data.error).toBe("range_too_long");
    expect(tooLong.data.next_step).toContain("2026-12-21");
  });

  it("rejects ranges that are backwards, past or too far ahead", async () => {
    const backwards = await run(checkAvailability, { ...ARGS, end_date: "2026-12-14" });
    expect(backwards.data.error).toBe("invalid_range");

    const past = await run(checkAvailability, { ...ARGS, date: "2026-12-01" });
    expect(past.data).toMatchObject({ error: "date_in_past", today: "2026-12-14" });

    const far = await run(checkAvailability, { ...ARGS, date: "2027-02-01" });
    expect(far.data).toMatchObject({ error: "too_far", last_bookable_date: "2027-01-13" });
    expect(far.outcome).toBe("out_of_range");
  });

  it("caps a long list and says so", async () => {
    const many = Array.from({ length: 70 }, (_, i) => {
      const minutes = 9 * 60 + 5 * i; // every 5 minutes from 09:00
      return slot(`2026-12-15T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
    });
    const deps = fakeDeps({ getSlots: vi.fn(async () => ({ timezone: ZONE, slots: many })) });
    const { data, text } = await run(checkAvailability, ARGS, deps);
    expect(data.slots).toHaveLength(60);
    expect(data).toMatchObject({ total: 70, truncated: true });
    expect(text).toContain("Showing the first 60 of 70");
  });

  it("lists the business's services when the service_id is wrong", async () => {
    const result = await run(checkAvailability, { ...ARGS, service_id: "00000000-0000-4000-8000-000000000000" });
    expect(result.data.error).toBe("service_not_found");
    expect(result.data.next_step).toContain(FADE_ID);
    expect(result.slug).toBe(BUSINESS.slug);
  });
});

describe("book_appointment", () => {
  it("books through createBooking as the calling assistant and returns the manage link", async () => {
    const deps = fakeDeps();
    const { data, text, outcome, slug } = await run(bookAppointment, { ...BOOK_ARGS, notes: "First visit" }, deps, "claude-ai/1.0");
    expect(deps.createBooking).toHaveBeenCalledWith({
      slug: BUSINESS.slug,
      serviceId: FADE_ID,
      start: new Date("2026-12-15T16:00:00Z"),
      customerName: "Ana Ruiz",
      customerContact: "+1 (512) 555-0199",
      notes: "First visit",
      source: "agent",
      agentClient: "claude-ai/1.0",
      requestId: BOOK_ARGS.request_id,
    });
    expect(data).toMatchObject({
      status: "confirmed",
      confirmation_code: CODE,
      replayed: false,
      start: "2026-12-15T10:00:00-06:00",
      end: "2026-12-15T10:45:00-06:00",
      timezone: ZONE,
      manage_url: `https://book.example/manage/token-${BOOKING_ID.slice(0, 8)}`,
      business: { slug: BUSINESS.slug, phone: BUSINESS.phone, address: "12 Main St, Austin, TX, 78701" },
    });
    expect(text).toContain(`Confirmation code: ${CODE}`);
    expect(text).toContain("Manage or cancel: https://book.example/manage/");
    expect(outcome).toBe("confirmed");
    expect(slug).toBe(BUSINESS.slug);
  });

  it("says a booking that needs the owner's approval is only requested", async () => {
    const deps = fakeDeps({ createBooking: vi.fn(async (request: BookingRequest) => booked(request, { status: "pending" })) });
    const { data, text, outcome } = await run(bookAppointment, BOOK_ARGS, deps);
    expect(data.status).toBe("pending");
    expect(text).toMatch(/^Requested:/);
    expect(outcome).toBe("pending");
  });

  it("returns the same booking when a request_id is retried", async () => {
    const deps = fakeDeps({ createBooking: vi.fn(async (request: BookingRequest) => booked(request, { replayed: true })) });
    const { data, outcome } = await run(bookAppointment, BOOK_ARGS, deps);
    expect(data.replayed).toBe(true);
    expect(outcome).toBe("replayed");
  });

  it("refuses a reused request_id that booked something else", async () => {
    const deps = fakeDeps({
      createBooking: vi.fn(async (request: BookingRequest) =>
        booked({ ...request, start: new Date("2026-12-15T15:00:00Z") }, { replayed: true }),
      ),
    });
    const result = await run(bookAppointment, BOOK_ARGS, deps);
    expect(result.data.error).toBe("request_id_reused");
    expect(result.data.next_step).toContain("new request_id");
  });

  it("gives no booking details when the request_id belongs to someone else's booking", async () => {
    const deps = fakeDeps({
      createBooking: vi.fn(async () => ({
        ok: false as const,
        error: "request_id_reused" as const,
        message: "That request_id was already used for another booking at this business. Make up a new one.",
      })),
    });
    const result = await run(bookAppointment, BOOK_ARGS, deps);
    expect(result.isError).toBe(true);
    expect(result.data.error).toBe("request_id_reused");
    expect(result.data.next_step).toContain("new request_id");
    expect(result.text).not.toMatch(/confirmation code/i);
  });

  it("says when a booking is at a demo business", async () => {
    const deps = fakeDeps({ getBusiness: vi.fn(async () => ({ ...BUSINESS, isDemo: true })) });
    const { text } = await run(bookAppointment, BOOK_ARGS, deps);
    expect(text).toContain("DEMO BUSINESS");
  });

  it("offers the nearest open times when the slot was just taken", async () => {
    const alternatives = [slot("2026-12-15T09:00"), slot("2026-12-15T13:00")];
    const deps = fakeDeps({
      createBooking: vi.fn(async () => ({ ok: false as const, error: "slot_taken" as const, message: "Taken.", alternatives })),
    });
    const result = await run(bookAppointment, BOOK_ARGS, deps);
    expect(result.data).toMatchObject({ error: "slot_taken", alternatives });
    expect(result.data.next_step).toContain("2026-12-15T13:00:00-06:00");
    expect(result.outcome).toBe("slot_taken");
  });

  it("passes on the business's phone when the contact hit the daily limit", async () => {
    const deps = fakeDeps({
      createBooking: vi.fn(async () => ({ ok: false as const, error: "limit_reached" as const, message: "Limit." })),
    });
    const result = await run(bookAppointment, BOOK_ARGS, deps);
    expect(result.data.error).toBe("limit_reached");
    expect(result.data.next_step).toContain(BUSINESS.phone);
  });

  it("explains book_slot's rule errors with a next step", async () => {
    const deps = fakeDeps({
      createBooking: vi.fn(async () => ({
        ok: false as const,
        error: "too_soon" as const,
        message: "Bookings need at least 60 minutes' notice.",
      })),
    });
    const result = await run(bookAppointment, BOOK_ARGS, deps);
    expect(result.data).toMatchObject({ error: "too_soon", message: "Bookings need at least 60 minutes' notice." });
    expect(result.data.next_step).toContain("check_availability");
  });

  it("rejects a start without a UTC offset, or in words, before booking anything", async () => {
    const deps = fakeDeps();
    for (const start of ["2026-12-15T10:00:00", "tomorrow at 10", "2026-12-15T25:00:00-06:00"]) {
      const result = await run(bookAppointment, { ...BOOK_ARGS, start }, deps);
      expect(result.data.error, start).toBe("invalid_input");
      expect(result.data.message).toContain("start:");
    }
    const noRequestId = await run(bookAppointment, { ...BOOK_ARGS, request_id: undefined }, deps);
    expect(noRequestId.data.message).toContain("request_id:");
    expect(deps.createBooking).not.toHaveBeenCalled();
  });

  it("says a retry is safe when something unexpected fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = fakeDeps({
      createBooking: vi.fn(async () => {
        throw new Error("connection terminated");
      }),
    });
    const result = await run(bookAppointment, BOOK_ARGS, deps);
    expect(result.data.error).toBe("unavailable");
    expect(result.data.next_step).toContain("same request_id");
    expect(result.text).not.toContain("connection terminated");
    vi.restoreAllMocks();
  });

  it("points to cancel_appointment when manage links aren't configured", async () => {
    const deps = fakeDeps({ manageUrl: () => null });
    const { data, text } = await run(bookAppointment, BOOK_ARGS, deps);
    expect(data.manage_url).toBeNull();
    expect(text).toContain("cancel_appointment");
  });
});

describe("cancel_appointment", () => {
  const ARGS = { confirmation_code: CODE.toLowerCase(), customer_contact: "512-555-0199" };

  it("cancels with the code and a matching contact", async () => {
    const deps = fakeDeps();
    const { data, text, outcome, slug } = await run(cancelAppointment, ARGS, deps);
    expect(deps.cancelBooking).toHaveBeenCalledWith(BOOKING_ID);
    expect(data).toEqual({
      confirmation_code: CODE,
      status: "cancelled",
      changed: true,
      business: { slug: BUSINESS.slug, name: BUSINESS.name, phone: BUSINESS.phone },
      service: "Skin fade",
      start: CUSTOMER_BOOKING.start,
      timezone: ZONE,
    });
    expect(text).toMatch(/^Cancelled:/);
    expect(outcome).toBe("cancelled");
    expect(slug).toBe(BUSINESS.slug);
  });

  it("answers the same way for a wrong contact as for an unknown code", async () => {
    const deps = fakeDeps();
    const wrongContact = await run(cancelAppointment, { ...ARGS, customer_contact: "512-555-0100" }, deps);
    const unknownCode = await run(cancelAppointment, { ...ARGS, confirmation_code: "ZZZZ2222" }, deps);
    expect(wrongContact.data).toEqual(unknownCode.data);
    expect(wrongContact.data.error).toBe("not_found");
    expect(deps.cancelBooking).not.toHaveBeenCalled();
  });

  it("changes nothing when the booking is already cancelled or was declined", async () => {
    const already = fakeDeps({
      cancelBooking: vi.fn(async () => ({ ok: true as const, changed: false, booking: { ...CUSTOMER_BOOKING, status: "cancelled" as const } })),
    });
    const again = await run(cancelAppointment, ARGS, already);
    expect(again.data).toMatchObject({ status: "cancelled", changed: false });
    expect(again.outcome).toBe("already_cancelled");

    const declinedDeps = fakeDeps({
      cancelBooking: vi.fn(async () => ({ ok: true as const, changed: false, booking: { ...CUSTOMER_BOOKING, status: "declined" as const } })),
    });
    const declined = await run(cancelAppointment, ARGS, declinedDeps);
    expect(declined.data.status).toBe("declined");
    expect(declined.outcome).toBe("declined");
  });

  it("sends the customer to the business once the appointment has started", async () => {
    const deps = fakeDeps({
      cancelBooking: vi.fn(async () => ({
        ok: false as const,
        error: "already_started" as const,
        booking: { ...CUSTOMER_BOOKING, upcoming: false },
      })),
    });
    const result = await run(cancelAppointment, ARGS, deps);
    expect(result.data.error).toBe("too_late");
    expect(result.data.next_step).toContain(BUSINESS.phone);
    expect(result.outcome).toBe("too_late");
  });
});
