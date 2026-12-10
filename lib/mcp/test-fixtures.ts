import { DateTime } from "luxon";
import { vi } from "vitest";
import type { Slot } from "@/lib/availability";
import type { CustomerBooking } from "@/lib/server/customer-bookings";
import type { BookingOutcome, BookingRequest, BusinessMatch, PublicBusiness } from "@/lib/server/storefront";
import type { McpEndpointDeps } from "./server";

// A made-up business and fake dependencies for the MCP tool and server tests.
// Only imported by tests.

export const ZONE = "America/Chicago";
/** Monday 14 December 2026, 09:00 in Chicago (UTC-6). */
export const NOW = new Date("2026-12-14T15:00:00Z");
export const FADE_ID = "6f1c2a8e-0b7d-4e59-9c3a-2d4b5e6f7a81";
export const TRIM_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
export const BOOKING_ID = "0c7e3b52-41d9-4f8a-b6e2-93a1c5d7f804";
export const CODE = "7KQ4MZ2X";

export const BUSINESS: PublicBusiness = {
  slug: "marias-barbershop",
  name: "Maria's Barbershop",
  category: "barbershop",
  description: "Classic cuts and fades.",
  phone: "(512) 555-0142",
  email: "hello@marias.example",
  website: "https://marias.example",
  address: "12 Main St",
  city: "Austin",
  region: "TX",
  postalCode: "78701",
  country: "US",
  lat: null,
  lng: null,
  timezone: ZONE,
  bookingMode: "auto",
  leadTimeMin: 60,
  horizonDays: 30,
  services: [
    { id: FADE_ID, name: "Skin fade", description: "Clippers and scissors.", durationMin: 45, priceCents: 3500, currency: "USD" },
    { id: TRIM_ID, name: "Beard trim", description: null, durationMin: 20, priceCents: null, currency: "USD" },
  ],
  hours: [
    ...[1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: "09:00:00", closes: "17:00:00" })),
    { weekday: 6, opens: "10:00:00", closes: "14:00:00" },
  ],
};

export const MATCH: BusinessMatch = {
  slug: BUSINESS.slug,
  name: BUSINESS.name,
  category: BUSINESS.category,
  description: BUSINESS.description,
  city: BUSINESS.city,
  region: BUSINESS.region,
  country: BUSINESS.country,
  timezone: ZONE,
  bookingMode: "auto",
  distanceKm: null,
  phone: null,
  lat: null,
  lng: null,
  services: [
    { ...BUSINESS.services[0], matchesQuery: true },
    { ...BUSINESS.services[1], matchesQuery: false },
  ],
  isDemo: false,
};

function iso(instant: DateTime): string {
  return instant.toISO({ suppressMilliseconds: true })!;
}

/** A slot from a Chicago wall-clock time, e.g. slot("2026-12-15T09:00"). */
export function slot(local: string, minutes = 45): Slot {
  const start = DateTime.fromISO(local, { zone: ZONE });
  return { start: iso(start), end: iso(start.plus({ minutes })) };
}

/** Open times for the skin fade: Tuesday morning and afternoon, Thursday morning. */
export const OPEN_SLOTS: Slot[] = [
  slot("2026-12-15T09:00"),
  slot("2026-12-15T10:00"),
  slot("2026-12-15T13:00"),
  slot("2026-12-15T15:30"),
  slot("2026-12-17T09:00"),
];

export const CUSTOMER_BOOKING: CustomerBooking = {
  id: BOOKING_ID,
  confirmationCode: CODE,
  status: "confirmed",
  start: "2026-12-15T09:00:00-06:00",
  end: "2026-12-15T09:45:00-06:00",
  timezone: ZONE,
  upcoming: true,
  customerName: "Ana Ruiz",
  customerContact: "+1 (512) 555-0199",
  source: "agent",
  business: {
    slug: BUSINESS.slug,
    name: BUSINESS.name,
    phone: BUSINESS.phone,
    email: BUSINESS.email,
    address: "12 Main St, Austin, TX, 78701",
    published: true,
  },
  service: { id: FADE_ID, name: "Skin fade", durationMin: 45, priceCents: 3500, currency: "USD" },
};

/** What book_slot answers for a request it accepts. */
export function booked(request: BookingRequest, overrides: { status?: "confirmed" | "pending"; replayed?: boolean } = {}): BookingOutcome {
  const start = DateTime.fromJSDate(request.start, { zone: ZONE });
  const minutes = BUSINESS.services.find((service) => service.id === request.serviceId)?.durationMin ?? 45;
  return {
    ok: true,
    replayed: overrides.replayed ?? false,
    booking: {
      id: BOOKING_ID,
      confirmationCode: CODE,
      status: overrides.status ?? "confirmed",
      serviceId: request.serviceId,
      start: iso(start),
      end: iso(start.plus({ minutes })),
      timezone: ZONE,
    },
  };
}

export function fakeDeps(overrides: Partial<McpEndpointDeps> = {}): McpEndpointDeps {
  return {
    findBusinesses: vi.fn(async () => [MATCH]),
    getBusiness: vi.fn(async (slug: string) => (slug === BUSINESS.slug ? BUSINESS : null)),
    getSlots: vi.fn(async (slug: string, serviceId: string, range: { from: string; to: string }) =>
      slug === BUSINESS.slug && serviceId === FADE_ID
        ? {
            timezone: ZONE,
            slots: OPEN_SLOTS.filter((open) => open.start.slice(0, 10) >= range.from && open.start.slice(0, 10) <= range.to),
          }
        : null,
    ),
    createBooking: vi.fn(async (request: BookingRequest) => booked(request)),
    findBookingByCode: vi.fn(async (code: string) => (code.toUpperCase() === CODE ? CUSTOMER_BOOKING : null)),
    cancelBooking: vi.fn(async () => ({
      ok: true as const,
      changed: true,
      booking: { ...CUSTOMER_BOOKING, status: "cancelled" as const },
    })),
    bookingPageUrl: (slug: string) => `https://book.example/b/${slug}`,
    manageUrl: (bookingId: string) => `https://book.example/manage/token-${bookingId.slice(0, 8)}`,
    logEvent: vi.fn(async () => {}),
    limitToolCall: vi.fn(() => ({ ok: true as const })),
    now: () => NOW,
    ...overrides,
  };
}
