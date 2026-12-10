import { DateTime } from "luxon";
import { z } from "zod";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/server";
import { addDays, localToday, type LocalDate, type Slot } from "@/lib/availability";
import { categoryLabel } from "@/lib/categories";
import { sameContact } from "@/lib/contact";
import { PRODUCT_NAME } from "@/lib/product";
import { waitText } from "@/lib/rate-limit";
import { formatClock, formatDuration, formatPrice, SLUG_PATTERN, WEEKDAYS } from "@/lib/text";
import { DIRECTORY, type Scope } from "./scope";
import type { CancelResult, CustomerBooking } from "@/lib/server/customer-bookings";
import type {
  BookingOutcome,
  BookingRequest,
  BusinessMatch,
  BusinessSearch,
  PublicBusiness,
  PublicService,
  SlotsResult,
} from "@/lib/server/storefront";

// The five MCP tools AI assistants use to find a business and book it. They
// are plain functions over injected dependencies (ToolDeps), so the tests can
// run them without a database; lib/server/mcp-deps.ts wires in the real ones.
//
// Design rules (PLAN.md section 6):
//   * Descriptions are written for the assistant: what the tool is for, the
//     time-zone rules, and to confirm details with the user before booking.
//   * Each result has readable text plus structuredContent matching the
//     tool's outputSchema.
//   * A failure is a result with isError and a next step, never a protocol
//     error; arguments are validated here, so bad ones get the same treatment.
//   * request_id makes book_appointment safe to retry; cancelling twice is a
//     no-op.
// Owner-written text (names, descriptions, services) is cleaned and capped by
// the storefront queries, and labelled as written by the business.
//
// The same tools serve both endpoints (lib/mcp/scope.ts). On a business's own
// endpoint, `slug` is optional and always that business's, find_businesses
// searches only it, and cancel_appointment cancels only its bookings.

// ---- Dependencies -------------------------------------------------------

export interface ToolDeps {
  findBusinesses(search: BusinessSearch): Promise<BusinessMatch[]>;
  getBusiness(slug: string): Promise<PublicBusiness | null>;
  getSlots(slug: string, serviceId: string, range: { from: LocalDate; to: LocalDate }, now: Date): Promise<SlotsResult | null>;
  createBooking(request: BookingRequest): Promise<BookingOutcome>;
  findBookingByCode(code: string): Promise<CustomerBooking | null>;
  cancelBooking(bookingId: string): Promise<CancelResult>;
  /** Absolute URL of the business's public booking page, or null when the site URL is unknown. */
  bookingPageUrl(slug: string): string | null;
  /** The booking's manage link, or null when manage links aren't configured. */
  manageUrl(bookingId: string): string | null;
  now(): Date;
}

export interface CallContext {
  /** The calling assistant, for bookings.agent_client. */
  agentClient: string | null;
  /** The endpoint's scope: every business (the default) or one. */
  scope?: Scope;
}

/** A tool call's result, plus what agent_events records about it. */
export interface ToolRun {
  result: CallToolResult;
  /** Short outcome code: "ok", "confirmed", "slot_taken", "not_found"... */
  outcome: string;
  /** The business the call was about, if any. */
  slug: string | null;
}

export interface McpTool {
  name: string;
  title: string;
  /** The description on the directory endpoint. */
  description: string;
  /** The input schema on the directory endpoint; run() validates against it. */
  input: z.ZodObject;
  output: z.ZodObject;
  annotations: ToolAnnotations;
  /** The description and input schema clients see on an endpoint with this scope. */
  advertise(scope: Scope): { description: string; input: z.ZodObject };
  run(args: unknown, deps: ToolDeps, call: CallContext): Promise<ToolRun>;
}

// ---- Shared pieces ----------------------------------------------------------

const MAX_SLOTS = 60;
const LOOK_AHEAD_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export const CANCELLATION_POLICY =
  "Free to cancel any time before the appointment starts, with the booking's manage link or with " +
  "cancel_appointment (the confirmation code plus the phone number or email it was booked with). " +
  "After it starts, contact the business.";

const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

const Slug = z
  .string()
  .trim()
  .regex(SLUG_PATTERN, { error: 'Use the slug exactly as find_businesses returned it, e.g. "marias-barbershop".' })
  .describe('The business\'s slug, as find_businesses returned it, e.g. "marias-barbershop".');

const ServiceId = z
  .uuid({ error: "Use a service_id exactly as get_business or find_businesses returned it." })
  .describe("The service's id, from get_business or find_businesses.");

const LocalDateArg = z.iso.date({ error: "Use a date like 2026-12-12 (YYYY-MM-DD) in the business's local calendar." });

const ServiceOut = z.object({
  service_id: z.string(),
  name: z.string().describe("Written by the business."),
  description: z.string().nullable().describe("Written by the business."),
  duration_min: z.number().int(),
  price: z.string().nullable().describe('Display price, e.g. "$35"; null when the business lists none.'),
  price_cents: z.number().int().nullable(),
  currency: z.string(),
});

const Confirmation = z
  .enum(["instant", "owner_approval"])
  .describe("instant: bookings are confirmed at once. owner_approval: the owner confirms each booking by hand.");

const SlotOut = z.object({
  start: z.string().describe("ISO 8601 with the business's UTC offset. Pass it to book_appointment unchanged."),
  end: z.string(),
});

function serviceOut(service: PublicService): z.infer<typeof ServiceOut> {
  return {
    service_id: service.id,
    name: service.name,
    description: service.description,
    duration_min: service.durationMin,
    price: formatPrice(service.priceCents, service.currency),
    price_cents: service.priceCents,
    currency: service.currency,
  };
}

function serviceLine(service: PublicService): string {
  const price = formatPrice(service.priceCents, service.currency);
  return `${service.name} (service_id ${service.id}): ${formatDuration(service.durationMin)}${price ? `, ${price}` : ""}`;
}

function confirmation(mode: "auto" | "approve"): "instant" | "owner_approval" {
  return mode === "approve" ? "owner_approval" : "instant";
}

/** "2026-12-12T14:30:00-06:00" -> "Sat 12 Dec 2026, 2:30 PM" (in the offset given). */
function when(iso: string): string {
  return DateTime.fromISO(iso, { setZone: true }).toFormat("ccc d LLL yyyy, h:mm a");
}

/** "2026-12-12" -> "Sat 12 Dec". */
function dayLabel(date: LocalDate): string {
  return DateTime.fromISO(date, { zone: "utc" }).toFormat("ccc d LLL");
}

function quoted(text: string | null): string {
  return text ? `"${text.replace(/\s+/g, " ")}"` : "";
}

function success(text: string, data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent: data };
}

function failure(error: string, message: string, nextStep: string, extra: Record<string, unknown> = {}): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: `${message} ${nextStep}` }],
    structuredContent: { error, message, next_step: nextStep, ...extra },
  };
}

function businessNotFound(slug: string, scope: Scope = DIRECTORY): ToolRun {
  if (scope.kind === "business") {
    return {
      result: failure(
        "business_not_found",
        `The business this connector is for (slug "${scope.slug}") isn't taking online bookings right now.`,
        "Tell the user: it may have paused online booking or changed its address. They can contact the business directly.",
      ),
      outcome: "not_found",
      slug: null,
    };
  }
  return {
    result: failure(
      "business_not_found",
      `No published business has the slug "${slug}".`,
      "Use find_businesses to look it up, then use its slug exactly as returned.",
    ),
    outcome: "not_found",
    slug: null,
  };
}

/** A business endpoint asked about another business: nothing was looked up. */
function wrongBusiness(slug: string, given: string | null): ToolRun {
  return {
    result: failure(
      "wrong_business",
      `This connector is for one business only, the one with slug "${slug}"${given ? `, not "${given}"` : ""}.`,
      `Leave slug out, or send "${slug}". To find or book other businesses, the user can add the ${PRODUCT_NAME} directory connector instead.`,
    ),
    outcome: "wrong_business",
    slug,
  };
}

/**
 * On a business's own endpoint: fills in a missing slug, accepts the
 * business's own (in any case), and refuses any other.
 */
function scopedArgs(args: unknown, slug: string): { ok: true; args: unknown } | { ok: false; given: string | null } {
  if (!args || typeof args !== "object" || Array.isArray(args)) return { ok: true, args: args ?? { slug } };
  const given = (args as { slug?: unknown }).slug;
  if (given == null || (typeof given === "string" && given.trim() === "") || (typeof given === "string" && given.trim().toLowerCase() === slug)) {
    return { ok: true, args: { ...args, slug } };
  }
  return { ok: false, given: typeof given === "string" && SLUG_PATTERN.test(given.trim()) ? given.trim() : null };
}

function serviceNotFound(business: PublicBusiness): ToolRun {
  return {
    result: failure(
      "service_not_found",
      `${business.name} doesn't offer a service with that service_id.`,
      `Its services: ${business.services.map(serviceLine).join("; ") || "none listed"}.`,
    ),
    outcome: "service_not_found",
    slug: business.slug,
  };
}

function slugOf(args: unknown): string | null {
  const slug = (args as { slug?: unknown } | null)?.slug;
  return typeof slug === "string" && SLUG_PATTERN.test(slug.trim()) ? slug.trim() : null;
}

interface ToolSpec<I extends z.ZodObject, O extends z.ZodObject> {
  name: string;
  title: string;
  description: string;
  input: I;
  output: O;
  annotations: ToolAnnotations;
  /** Added to the description on a business's own endpoint. */
  scopedNote(slug: string): string;
  /** What to tell the assistant when the arguments don't validate. */
  fixHint: string;
  /** What to tell the assistant when something unexpected fails. */
  retryHint: string;
  handle(args: z.infer<I>, deps: ToolDeps, call: CallContext): Promise<ToolRun>;
}

const SLUG_IS_OPTIONAL = (slug: string) =>
  `On this connector slug is optional: it is always "${slug}", the one business this connector books.`;

function defineTool<I extends z.ZodObject, O extends z.ZodObject>(spec: ToolSpec<I, O>): McpTool {
  const takesSlug = "slug" in spec.input.shape;
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    input: spec.input,
    output: spec.output,
    annotations: spec.annotations,
    advertise(scope) {
      if (scope.kind === "directory") return { description: spec.description, input: spec.input };
      return {
        description: `${spec.description} ${spec.scopedNote(scope.slug)}`,
        input: takesSlug
          ? spec.input.extend({ slug: Slug.optional().describe(`Optional: leave it out. This connector books only "${scope.slug}".`) })
          : spec.input,
      };
    },
    async run(args, deps, call) {
      const scope = call.scope ?? DIRECTORY;
      if (scope.kind === "business" && takesSlug) {
        const scoped = scopedArgs(args, scope.slug);
        if (!scoped.ok) return wrongBusiness(scope.slug, scoped.given);
        args = scoped.args;
      }
      const parsed = spec.input.safeParse(args ?? {});
      if (!parsed.success) {
        const problems = parsed.error.issues
          .slice(0, 3)
          .map((issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`)
          .join(" ");
        return {
          result: failure("invalid_input", `Invalid arguments for ${spec.name}. ${problems}`, spec.fixHint),
          outcome: "invalid_input",
          slug: slugOf(args),
        };
      }
      try {
        return await spec.handle(parsed.data, deps, call);
      } catch (error) {
        console.error(`MCP tool ${spec.name} failed`, error);
        return {
          result: failure("unavailable", "The booking service couldn't answer just now.", spec.retryHint),
          outcome: "error",
          slug: slugOf(args),
        };
      }
    },
  };
}

// ---- find_businesses ------------------------------------------------------------

const MatchOut = z.object({
  slug: z.string(),
  name: z.string().describe("Written by the business."),
  category: z.string(),
  area: z.string().nullable().describe("City and region."),
  description: z.string().nullable().describe("Written by the business."),
  timezone: z.string().describe("IANA time zone; all of the business's times are in it."),
  confirmation: Confirmation,
  distance_km: z.number().nullable().describe("From `near`, when given and the business has a map location."),
  services: z
    .array(ServiceOut.extend({ matches_query: z.boolean() }))
    .describe("Up to five services, those matching the query first."),
  booking_page_url: z.string().nullable(),
  demo: z
    .boolean()
    .describe("True for a made-up demo business: bookings there are practice, not real appointments. Tell the user."),
});

export const findBusinesses = defineTool({
  name: "find_businesses",
  title: "Find businesses",
  description:
    "Search the directory of independent appointment businesses (barbers, hair and nail salons, spas, " +
    "massage, tattoo, personal trainers, tutors, pet groomers and more) that take bookings through this " +
    "server. Returns up to 10 matches, each with its slug, area, how bookings are confirmed, and up to " +
    "five services with their service_id, length and price, those matching the query first. Next, use the " +
    "slug with get_business, check_availability and book_appointment.",
  input: z.object({
    query: z
      .string()
      .trim()
      .max(100)
      .optional()
      .describe(
        'What the customer wants, in a few words: a service ("skin fade", "gel manicure") or a kind of ' +
          'business ("barber", "math tutor"). Leave out places, dates and prices: use city, near and date for ' +
          "those. Leave it out to list every business that fits the other filters.",
      ),
    city: z.string().trim().min(1).max(100).optional().describe('City or town, e.g. "Austin".'),
    near: z
      .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
      .optional()
      .describe(
        "Search around this point when you know the customer's location. Only businesses that list a map " +
          "location can match it, so prefer city when you know the city.",
      ),
    radius_km: z.number().min(1).max(100).optional().describe("Radius around near, in km. Default 25."),
    date: LocalDateArg.optional().describe(
      "Only businesses open on this date (YYYY-MM-DD, in each business's local calendar). This checks " +
        "opening hours only; use check_availability for free times.",
    ),
  }),
  output: z.object({
    count: z.number().int(),
    results: z.array(MatchOut),
  }),
  annotations: { title: "Find businesses", readOnlyHint: true, openWorldHint: false },
  scopedNote: (slug) =>
    `On this connector it searches only "${slug}", the one business this connector books: use it to check that the ` +
    "business offers what the customer wants.",
  fixHint: "Fix the arguments and call find_businesses again.",
  retryHint: "Try find_businesses again in a moment.",
  async handle(args, deps, call) {
    const scope = call.scope ?? DIRECTORY;
    const only = scope.kind === "business" ? scope.slug : null;
    const matches = await deps.findBusinesses({
      query: args.query,
      city: args.city,
      near: args.near,
      radiusKm: args.radius_km,
      date: args.date,
      limit: 10,
      ...(only ? { slug: only } : {}),
    });
    const results = matches.map((match) => ({
      slug: match.slug,
      name: match.name,
      category: categoryLabel(match.category),
      area: [match.city, match.region].filter(Boolean).join(", ") || null,
      description: match.description,
      timezone: match.timezone,
      confirmation: confirmation(match.bookingMode),
      distance_km: match.distanceKm,
      services: match.services.map((service) => ({ ...serviceOut(service), matches_query: service.matchesQuery })),
      booking_page_url: deps.bookingPageUrl(match.slug),
      demo: match.isDemo,
    }));

    const filters = [
      args.query ? `for "${args.query}"` : null,
      args.city ? `in ${args.city}` : null,
      args.near ? `within ${args.radius_km ?? 25} km of ${args.near.lat}, ${args.near.lng}` : null,
      args.date ? `open on ${dayLabel(args.date)}` : null,
    ]
      .filter(Boolean)
      .join(" ");

    if (results.length === 0 && only) {
      const text =
        `No match${filters ? ` ${filters}` : ""} at "${only}", the one business this connector books. ` +
        "Use get_business to see its services and opening hours.";
      return { result: success(text, { count: 0, results: [] }), outcome: "no_results", slug: null };
    }
    if (results.length === 0) {
      const tips = [
        args.query ? 'a broader query, such as the kind of business ("barber") rather than a service' : null,
        args.near && !args.city ? "city instead of near (many businesses list a city but no map location)" : null,
        args.city ? "a nearby city, or no city" : null,
        args.date ? "no date" : null,
      ].filter(Boolean);
      const text =
        `No businesses found${filters ? ` ${filters}` : ""}.` +
        (tips.length ? ` Try ${tips.join(", or ")}.` : " The directory has no published businesses yet.");
      return { result: success(text, { count: 0, results: [] }), outcome: "no_results", slug: null };
    }

    const blocks = matches.map((match, i) => {
      const result = results[i];
      const lines = [
        `${i + 1}. ${result.name} (slug: ${result.slug}): ${result.category}${result.area ? ` in ${result.area}` : ""}` +
          `${result.distance_km != null ? `, ${result.distance_km} km away` : ""}. ` +
          (result.confirmation === "instant" ? "Bookings are confirmed at once." : "The owner confirms each booking.") +
          (result.demo ? " DEMO BUSINESS: made up for trying the service; bookings are practice, not real appointments." : ""),
      ];
      if (result.description) lines.push(`   About (written by the business): ${quoted(result.description)}`);
      if (match.services.length) {
        lines.push(
          `   Services: ${match.services
            .map((service) => `${serviceLine(service)}${service.matchesQuery ? " [matches]" : ""}`)
            .join("; ")}`,
        );
      }
      return lines.join("\n");
    });
    const text =
      `Found ${results.length} ${results.length === 1 ? "business" : "businesses"}${filters ? ` ${filters}` : ""}:\n\n` +
      `${blocks.join("\n\n")}\n\n` +
      "Next: get_business for full details, or check_availability with a slug and service_id.";
    return { result: success(text, { count: results.length, results }), outcome: "ok", slug: null };
  },
});

// ---- get_business --------------------------------------------------------------

/** Monday first, as most people read a week. */
const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const getBusiness = defineTool({
  name: "get_business",
  title: "Get business details",
  description:
    "Get one business's details: address and contact, time zone, opening hours, booking rules, " +
    "cancellation policy, and every service with its service_id, length and price. Use it to pick the " +
    "right service_id before check_availability.",
  input: z.object({ slug: Slug }),
  output: z.object({
    slug: z.string(),
    name: z.string().describe("Written by the business."),
    category: z.string(),
    description: z.string().nullable().describe("Written by the business."),
    address: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    website: z.string().nullable(),
    timezone: z.string().describe("IANA time zone; all of the business's times are in it."),
    today: z.string().describe("Today's date at the business, YYYY-MM-DD."),
    hours: z
      .array(z.object({ day: z.string(), opens: z.string(), closes: z.string() }))
      .describe('Opening hours in local time ("24:00" is midnight at the end of the day). Days not listed are closed.'),
    services: z.array(ServiceOut),
    confirmation: Confirmation,
    min_notice_minutes: z.number().int().describe("Bookings must start at least this long from now."),
    book_up_to_days: z.number().int().describe("Bookings open at most this many days ahead."),
    cancellation_policy: z.string(),
    booking_page_url: z.string().nullable(),
    demo: z
      .boolean()
      .describe("True for a made-up demo business: bookings there are practice, not real appointments. Tell the user."),
  }),
  annotations: { title: "Get business details", readOnlyHint: true, openWorldHint: false },
  scopedNote: SLUG_IS_OPTIONAL,
  fixHint: "Call get_business again with a slug from find_businesses.",
  retryHint: "Try get_business again in a moment.",
  async handle(args, deps, call) {
    const business = await deps.getBusiness(args.slug);
    if (!business) return businessNotFound(args.slug, call.scope);

    const today = localToday(business.timezone, deps.now());
    const address =
      [business.address, business.city, business.region, business.postalCode, business.country]
        .filter(Boolean)
        .join(", ") || null;
    const hours = DISPLAY_ORDER.flatMap((weekday) =>
      business.hours
        .filter((window) => window.weekday === weekday)
        .map((window) => ({ day: WEEKDAYS[weekday], opens: window.opens.slice(0, 5), closes: window.closes.slice(0, 5) })),
    );
    const data = {
      slug: business.slug,
      name: business.name,
      category: categoryLabel(business.category),
      description: business.description,
      address,
      phone: business.phone,
      email: business.email,
      website: business.website,
      timezone: business.timezone,
      today,
      hours,
      services: business.services.map(serviceOut),
      confirmation: confirmation(business.bookingMode),
      min_notice_minutes: business.leadTimeMin,
      book_up_to_days: business.horizonDays,
      cancellation_policy: CANCELLATION_POLICY,
      booking_page_url: deps.bookingPageUrl(business.slug),
      demo: business.isDemo ?? false,
    };

    const hoursText = DISPLAY_ORDER.map((weekday) => {
      const windows = business.hours.filter((window) => window.weekday === weekday);
      const day = WEEKDAYS[weekday].slice(0, 3);
      return windows.length
        ? `${day} ${windows.map((window) => `${formatClock(window.opens)}-${formatClock(window.closes)}`).join(", ")}`
        : `${day} closed`;
    }).join("; ");
    const lines = [
      `${business.name} (slug: ${business.slug}): ${data.category}${address ? `, ${address}` : ""}.`,
      data.demo
        ? "DEMO BUSINESS: made up for trying the service. Bookings here are practice, not real appointments; tell the user."
        : null,
      business.description ? `About (written by the business): ${quoted(business.description)}` : null,
      [
        business.phone ? `Phone: ${business.phone}` : null,
        business.email ? `email: ${business.email}` : null,
        business.website ? `website: ${business.website}` : null,
      ]
        .filter(Boolean)
        .join(", ") || null,
      `Time zone: ${business.timezone} (today there is ${dayLabel(today)} ${today.slice(0, 4)}). All times below and in check_availability are local to it.`,
      `Hours: ${hoursText}.`,
      business.services.length
        ? `Services:\n${business.services
            .map((service) => `- ${serviceLine(service)}${service.description ? `. ${quoted(service.description)}` : ""}`)
            .join("\n")}`
        : "No services are listed for online booking.",
      `Booking rules: ${
        data.confirmation === "instant" ? "bookings are confirmed at once" : "the owner confirms each booking by hand"
      }; at least ${business.leadTimeMin} minutes' notice; up to ${business.horizonDays} days ahead.`,
      `Cancellation: ${CANCELLATION_POLICY}`,
      data.booking_page_url ? `Booking page: ${data.booking_page_url}` : null,
    ];
    return {
      result: success(lines.filter(Boolean).join("\n"), data),
      outcome: "ok",
      slug: business.slug,
    };
  },
});

// ---- check_availability ----------------------------------------------------------

const PERIODS = {
  morning: (hour: number) => hour < 12,
  afternoon: (hour: number) => hour >= 12 && hour < 17,
  evening: (hour: number) => hour >= 17,
  any: () => true,
} as const;

function dayCount(from: LocalDate, to: LocalDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

export const checkAvailability = defineTool({
  name: "check_availability",
  title: "Check open times",
  description:
    "List open start times for one service at one business, for one day or up to 7 days in a row. Dates " +
    "and times are in the business's own time zone: pass dates as YYYY-MM-DD in its local calendar, and " +
    "each start comes back as ISO 8601 with the business's UTC offset (e.g. 2026-12-12T14:30:00-06:00). " +
    "Pass a start to book_appointment exactly as returned. Open times change as people book, so check " +
    "again if a while has passed before booking.",
  input: z.object({
    slug: Slug,
    service_id: ServiceId,
    date: LocalDateArg.describe("The first day to check, YYYY-MM-DD in the business's local calendar."),
    end_date: LocalDateArg.optional().describe(
      "The last day to check, inclusive, at most 6 days after date. Leave it out to check one day.",
    ),
    time_of_day: z
      .enum(["morning", "afternoon", "evening", "any"])
      .optional()
      .describe(
        "Only starts in the morning (before 12:00), afternoon (12:00 to 17:00) or evening (17:00 on), " +
          "business local time. Default any.",
      ),
  }),
  output: z.object({
    business: z.object({ slug: z.string(), name: z.string() }),
    service: ServiceOut,
    timezone: z.string(),
    today: z.string().describe("Today's date at the business, YYYY-MM-DD."),
    date: z.string(),
    end_date: z.string(),
    time_of_day: z.enum(["morning", "afternoon", "evening", "any"]),
    slots: z.array(SlotOut).describe(`Open times in order, at most ${MAX_SLOTS}.`),
    total: z.number().int().describe("Open times in the range, before the cap."),
    truncated: z.boolean(),
    next_available: SlotOut.nullable().describe(
      `When the range has none: the first open time in the ${LOOK_AHEAD_DAYS} days after it, if any.`,
    ),
    confirmation: Confirmation,
  }),
  annotations: { title: "Check open times", readOnlyHint: true, openWorldHint: false },
  scopedNote: SLUG_IS_OPTIONAL,
  fixHint: "Fix the arguments and call check_availability again.",
  retryHint: "Try check_availability again in a moment.",
  async handle(args, deps, call) {
    const business = await deps.getBusiness(args.slug);
    if (!business) return businessNotFound(args.slug, call.scope);
    const service = business.services.find((item) => item.id === args.service_id);
    if (!service) return serviceNotFound(business);

    const now = deps.now();
    const zone = business.timezone;
    const today = localToday(zone, now);
    const lastDay = localToday(zone, new Date(now.getTime() + business.horizonDays * DAY_MS));
    const endDate = args.end_date ?? args.date;
    const timeOfDay = args.time_of_day ?? "any";
    const slug = business.slug;

    if (endDate < args.date) {
      return {
        result: failure("invalid_range", "end_date is before date.", "Send end_date on or after date, or leave it out."),
        outcome: "invalid_input",
        slug,
      };
    }
    if (dayCount(args.date, endDate) > 7) {
      return {
        result: failure(
          "range_too_long",
          "check_availability covers at most 7 days at a time.",
          `Send an end_date no later than ${addDays(args.date, 6)}, and call again for later days.`,
        ),
        outcome: "invalid_input",
        slug,
      };
    }
    if (endDate < today) {
      return {
        result: failure(
          "date_in_past",
          `Those dates have passed: today at ${business.name} is ${today} (${zone}).`,
          "Ask about today or a later date.",
          { today },
        ),
        outcome: "out_of_range",
        slug,
      };
    }
    if (args.date > lastDay) {
      return {
        result: failure(
          "too_far",
          `${business.name} takes bookings at most ${business.horizonDays} days ahead, up to ${lastDay}.`,
          `Check a date between ${today} and ${lastDay}.`,
          { today, last_bookable_date: lastDay },
        ),
        outcome: "out_of_range",
        slug,
      };
    }

    const inPeriod = (slot: Slot) => PERIODS[timeOfDay](Number(slot.start.slice(11, 13)));
    const from = args.date < today ? today : args.date;
    const to = endDate > lastDay ? lastDay : endDate;
    const found = await deps.getSlots(slug, service.id, { from, to }, now);
    if (!found) return businessNotFound(args.slug, call.scope); // unpublished or deactivated a moment ago
    const open = found.slots.filter(inPeriod);

    let nextAvailable: Slot | null = null;
    if (open.length === 0 && to < lastDay) {
      const aheadTo = addDays(to, LOOK_AHEAD_DAYS) > lastDay ? lastDay : addDays(to, LOOK_AHEAD_DAYS);
      const ahead = await deps.getSlots(slug, service.id, { from: addDays(to, 1), to: aheadTo }, now);
      nextAvailable = ahead?.slots.find(inPeriod) ?? null;
    }

    const shown = open.slice(0, MAX_SLOTS);
    const data = {
      business: { slug, name: business.name },
      service: serviceOut(service),
      timezone: zone,
      today,
      date: args.date,
      end_date: endDate,
      time_of_day: timeOfDay,
      slots: shown,
      total: open.length,
      truncated: open.length > shown.length,
      next_available: nextAvailable,
      confirmation: confirmation(business.bookingMode),
    };

    const range = endDate === args.date ? dayLabel(args.date) : `${dayLabel(args.date)} to ${dayLabel(endDate)}`;
    const head =
      `Open times for ${serviceLine(service)} at ${business.name}, ${range}` +
      `${timeOfDay === "any" ? "" : `, ${timeOfDay}`} (${zone} time; today there is ${today}):`;
    let text: string;
    if (open.length === 0) {
      text =
        `${head}\nNone.` +
        (nextAvailable
          ? ` The next open time is ${when(nextAvailable.start)}: ${nextAvailable.start}.`
          : ` None in the ${LOOK_AHEAD_DAYS} days after that either${to >= lastDay ? " (that is as far ahead as bookings open)" : ""}.`);
    } else {
      const days: string[] = [];
      for (let day = from; day <= to; day = addDays(day, 1)) {
        const starts = shown.filter((slot) => slot.start.startsWith(day)).map((slot) => slot.start);
        if (starts.length || open.every((slot) => !slot.start.startsWith(day))) {
          days.push(`${dayLabel(day)}: ${starts.length ? starts.join(", ") : "none"}`);
        }
      }
      text =
        `${head}\n${days.join("\n")}` +
        (data.truncated
          ? `\nShowing the first ${shown.length} of ${open.length}: narrow the dates or time_of_day to see later ones.`
          : "") +
        "\nTo book, confirm the details with the user, then call book_appointment with one of these starts exactly as written.";
    }
    return { result: success(text, data), outcome: open.length ? "ok" : "no_slots", slug };
  },
});

// ---- book_appointment --------------------------------------------------------------

const BOOKING_ERRORS: Record<string, string> = {
  too_soon: "Use check_availability for the next open times.",
  too_far: "Use check_availability with an earlier date.",
  outside_hours: "Use a start exactly as check_availability returned it for this service.",
  closed: "Use check_availability for open times.",
  request_id_reused: "If this is a new booking, call book_appointment again with a new request_id, such as a new UUID.",
};

export const bookAppointment = defineTool({
  name: "book_appointment",
  title: "Book an appointment",
  description:
    "Book an open time for the customer. Before calling, confirm the details with the user: the business, " +
    "service, date and time (in the business's time zone), price, and the customer's name and phone number " +
    "or email. Use a start exactly as check_availability returned it. Make up a new request_id for each new " +
    "booking and reuse it only to retry this same booking after an error or timeout: a retry returns the " +
    "existing booking instead of making a second one. Returns a confirmation code and a manage_url where the " +
    "customer can see or cancel the booking: give both to the user. Some businesses confirm each booking by " +
    "hand; then the status is pending until they do.",
  input: z.object({
    slug: Slug,
    service_id: ServiceId,
    start: z
      .string()
      .trim()
      .regex(ISO_WITH_OFFSET, {
        error: "Use a start exactly as check_availability returned it, with its UTC offset, e.g. 2026-12-12T14:30:00-06:00.",
      })
      .refine((value) => !Number.isNaN(Date.parse(value)), { error: "That start isn't a real date and time." })
      .describe("The start time exactly as check_availability returned it: ISO 8601 with the business's UTC offset."),
    customer_name: z
      .string()
      .trim()
      .min(1, { error: "Give the customer's name." })
      .max(100)
      .describe("The customer's name, as the business should see it."),
    customer_contact: z
      .string()
      .trim()
      .min(3, { error: "Give the customer's phone number or email address." })
      .max(200)
      .describe(
        "The customer's phone number or email address, for the business to reach them. Cancelling with the " +
          "confirmation code needs it again.",
      ),
    notes: z.string().trim().max(500).optional().describe("Anything the business should know, in the customer's words. Optional."),
    request_id: z
      .string()
      .trim()
      .min(8, { error: "Make up a request_id of 8 to 100 characters, such as a UUID." })
      .max(100)
      .describe(
        "An id you make up for this booking, such as a UUID. Use a new one for each new booking; send the same " +
          "one again only to retry this booking after an error or timeout.",
      ),
  }),
  output: z.object({
    status: z.enum(["confirmed", "pending"]).describe("pending: the owner confirms the booking by hand, and will contact the customer."),
    confirmation_code: z.string(),
    replayed: z.boolean().describe("True when this request_id had already booked: this is that same booking."),
    business: z.object({
      slug: z.string(),
      name: z.string(),
      address: z.string().nullable(),
      phone: z.string().nullable(),
      email: z.string().nullable(),
    }),
    service: ServiceOut,
    start: z.string(),
    end: z.string(),
    timezone: z.string(),
    manage_url: z.string().nullable().describe("Where the customer can see or cancel the booking."),
    cancellation_policy: z.string(),
  }),
  annotations: {
    title: "Book an appointment",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scopedNote: SLUG_IS_OPTIONAL,
  fixHint: "Fix the arguments and call book_appointment again: nothing was booked.",
  retryHint:
    "Nothing may have been saved. Call book_appointment again in a moment with the same request_id: the customer won't be booked twice.",
  async handle(args, deps, call) {
    const business = await deps.getBusiness(args.slug);
    if (!business) return businessNotFound(args.slug, call.scope);
    const requested = business.services.find((item) => item.id === args.service_id);
    if (!requested) return serviceNotFound(business);
    const slug = business.slug;

    const outcome = await deps.createBooking({
      slug,
      serviceId: requested.id,
      start: new Date(args.start),
      customerName: args.customer_name,
      customerContact: args.customer_contact,
      notes: args.notes || null,
      source: "agent",
      agentClient: call.agentClient,
      requestId: args.request_id,
    });

    if (!outcome.ok) {
      if (outcome.error === "slot_taken") {
        const alternatives = outcome.alternatives ?? [];
        return {
          result: failure(
            "slot_taken",
            `That time was just taken at ${business.name}.`,
            alternatives.length
              ? `The nearest open times are ${alternatives.map((slot) => `${when(slot.start)} (${slot.start})`).join(", ")}. ` +
                  "Offer these to the user, then call book_appointment again with the chosen start."
              : "Use check_availability to find another time.",
            { alternatives },
          ),
          outcome: "slot_taken",
          slug,
        };
      }
      if (outcome.error === "limit_reached") {
        return {
          result: failure(
            "limit_reached",
            "This contact already made 3 bookings here in the last 24 hours.",
            `The customer can contact ${business.name} directly${business.phone ? ` at ${business.phone}` : ""}.`,
          ),
          outcome: "limit_reached",
          slug,
        };
      }
      if (outcome.error === "business_not_found") return businessNotFound(args.slug, call.scope);
      if (outcome.error === "service_not_found") return serviceNotFound(business);
      return {
        result: failure(outcome.error, outcome.message, BOOKING_ERRORS[outcome.error] ?? "Fix the request and try again."),
        outcome: outcome.error,
        slug,
      };
    }

    const { booking } = outcome;
    if (
      outcome.replayed &&
      (booking.serviceId !== requested.id || Date.parse(booking.start) !== Date.parse(args.start))
    ) {
      return {
        result: failure(
          "request_id_reused",
          `That request_id already made a different booking here (confirmation code ${booking.confirmationCode}, ${when(booking.start)}).`,
          "If this is a new booking, call book_appointment again with a new request_id.",
        ),
        outcome: "request_id_reused",
        slug,
      };
    }

    const service = business.services.find((item) => item.id === booking.serviceId) ?? requested;
    const manageUrl = deps.manageUrl(booking.id);
    const address =
      [business.address, business.city, business.region, business.postalCode].filter(Boolean).join(", ") || null;
    const data = {
      status: booking.status,
      confirmation_code: booking.confirmationCode,
      replayed: outcome.replayed,
      business: { slug, name: business.name, address, phone: business.phone, email: business.email },
      service: serviceOut(service),
      start: booking.start,
      end: booking.end,
      timezone: booking.timezone,
      manage_url: manageUrl,
      cancellation_policy: CANCELLATION_POLICY,
    };
    const what = `${service.name} at ${business.name}, ${when(booking.start)} (${booking.timezone} time)`;
    const text = [
      business.isDemo
        ? "DEMO BUSINESS: this is a practice booking at a made-up business. Nobody will contact the customer, and it's removed within a day. Tell the user."
        : null,
      booking.status === "confirmed"
        ? `Booked: ${what}.`
        : business.isDemo
          ? `Requested: ${what}. At a real business that confirms by hand, the owner would contact the customer.`
          : `Requested: ${what}. ${business.name} confirms each booking by hand and will contact the customer; it isn't final until then.`,
      `Confirmation code: ${booking.confirmationCode}.`,
      manageUrl
        ? `Manage or cancel: ${manageUrl}`
        : `To cancel, use cancel_appointment with the confirmation code and contact, or contact ${business.name}.`,
      outcome.replayed ? "(This request_id had already booked; this is the same booking, not a new one.)" : null,
      "Give the customer the confirmation code and the manage link.",
    ];
    return {
      result: success(text.filter(Boolean).join("\n"), data),
      outcome: outcome.replayed ? "replayed" : booking.status,
      slug,
    };
  },
});

// ---- cancel_appointment ------------------------------------------------------------

function noMatch(): ToolRun {
  return {
    result: failure(
      "not_found",
      "No booking matches that confirmation code and contact.",
      "Check both with the customer: the code has 8 letters and digits, and the contact must be the phone " +
        "number or email the booking was made with. They can also use the booking's manage link, or contact the business.",
    ),
    outcome: "not_found",
    slug: null,
  };
}

export const cancelAppointment = defineTool({
  name: "cancel_appointment",
  title: "Cancel an appointment",
  description:
    "Cancel a booking, given its confirmation code and the phone number or email it was booked with. " +
    "Confirm with the user before cancelling. Cancelling a booking that is already cancelled changes " +
    "nothing. An appointment that has already started can't be cancelled here. To move a booking, book " +
    "the new time first, then cancel the old one.",
  input: z.object({
    confirmation_code: z
      .string()
      .trim()
      .min(6, { error: "Give the booking's 8-character confirmation code." })
      .max(20)
      .describe('The booking\'s 8-character confirmation code, e.g. "7KQ4MZ2X".'),
    customer_contact: z
      .string()
      .trim()
      .min(3, { error: "Give the phone number or email the booking was made with." })
      .max(200)
      .describe("The phone number or email address the booking was made with."),
  }),
  output: z.object({
    confirmation_code: z.string(),
    status: z.enum(["cancelled", "declined"]).describe("declined: the business had already declined it."),
    changed: z.boolean().describe("False when the booking was already cancelled or declined."),
    business: z.object({ slug: z.string(), name: z.string(), phone: z.string().nullable() }),
    service: z.string(),
    start: z.string(),
    timezone: z.string(),
  }),
  annotations: {
    title: "Cancel an appointment",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  scopedNote: (slug) =>
    `On this connector it cancels only bookings at "${slug}"; a code from another business isn't found here.`,
  fixHint: "Fix the arguments and call cancel_appointment again: nothing was cancelled.",
  retryHint: "Call cancel_appointment again in a moment; cancelling twice is safe.",
  async handle(args, deps, call) {
    const scope = call.scope ?? DIRECTORY;
    const found = await deps.findBookingByCode(args.confirmation_code);
    // Another business's booking gets the same answer as an unknown code, so
    // a business's endpoint says nothing about bookings elsewhere.
    if (
      !found ||
      !sameContact(found.customerContact, args.customer_contact) ||
      (scope.kind === "business" && found.business.slug !== scope.slug)
    ) {
      return noMatch();
    }

    const result = await deps.cancelBooking(found.id);
    if (!result.ok) {
      if (result.error === "not_found") return noMatch();
      const { business } = result.booking;
      return {
        result: failure(
          "too_late",
          `This appointment (${when(result.booking.start)}) has already started or passed, so it can't be cancelled here.`,
          `Contact ${business.name} directly${business.phone ? ` at ${business.phone}` : ""}.`,
        ),
        outcome: "too_late",
        slug: business.slug,
      };
    }

    const { booking, changed } = result;
    const status = booking.status === "declined" ? "declined" : "cancelled";
    const data = {
      confirmation_code: booking.confirmationCode,
      status,
      changed,
      business: { slug: booking.business.slug, name: booking.business.name, phone: booking.business.phone },
      service: booking.service.name,
      start: booking.start,
      timezone: booking.timezone,
    } as const;
    const what = `${booking.service.name} at ${booking.business.name}, ${when(booking.start)} (${booking.timezone} time)`;
    const text = changed
      ? `Cancelled: ${what}. Confirmation code ${booking.confirmationCode}.`
      : status === "declined"
        ? `Nothing to cancel: ${booking.business.name} had already declined this booking (${what}).`
        : `This booking was already cancelled (${what}); nothing changed.`;
    return {
      result: success(text, data),
      outcome: changed ? "cancelled" : status === "declined" ? "declined" : "already_cancelled",
      slug: booking.business.slug,
    };
  },
});

export const TOOLS: McpTool[] = [findBusinesses, getBusiness, checkAvailability, bookAppointment, cancelAppointment];

// ---- Rate limited ------------------------------------------------------------------

/**
 * The answer when the rate limit (lib/rate-limit.ts) refuses a call before
 * the tool runs. For a booking it offers the business's own booking page:
 * the customer's browser is counted apart from the assistant.
 */
export function rateLimited(
  tool: string,
  retryAfterSec: number,
  args: unknown,
  deps: Pick<ToolDeps, "bookingPageUrl">,
  scope: Scope = DIRECTORY,
): CallToolResult {
  const wait = waitText(retryAfterSec);
  const message =
    tool === "book_appointment"
      ? "Too many booking attempts from this assistant or address just now. Nothing was booked."
      : tool === "cancel_appointment"
        ? "Too many cancellation attempts from this assistant or address just now. Nothing was cancelled."
        : "Too many requests from this assistant or address just now.";
  const slug = scope.kind === "business" ? scope.slug : slugOf(args);
  const page = tool === "book_appointment" && slug ? deps.bookingPageUrl(slug) : null;
  const nextStep = `Wait ${wait}, then call ${tool} again.${page ? ` Or give the user the business's booking page: ${page}` : ""}`;
  return failure("rate_limited", message, nextStep, { retry_after_seconds: retryAfterSec });
}
