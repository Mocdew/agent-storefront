import "server-only";
import { DateTime } from "luxon";
import {
  addDays,
  findSlots,
  nearestSlots,
  type LocalDate,
  type OpeningWindow,
  type Slot,
} from "@/lib/availability";
import { cleanText, SLUG_PATTERN } from "@/lib/text";
import { database } from "./db";

// What the public booking page, the booking API and (week 2) the MCP tools read
// and write. Everything here runs as amplify_admin, so each function returns
// only what may be public: never other customers' bookings.

const DAY = 24 * 60 * 60 * 1000;

export interface PublicService {
  id: string;
  name: string;
  description: string | null;
  durationMin: number;
  priceCents: number | null;
  currency: string;
}

export interface PublicBusiness {
  slug: string;
  name: string;
  category: string;
  description: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string | null;
  lat: number | null;
  lng: number | null;
  timezone: string;
  bookingMode: "auto" | "approve";
  leadTimeMin: number;
  horizonDays: number;
  services: PublicService[];
  hours: OpeningWindow[];
}

interface BusinessRow {
  slug: string;
  name: string;
  category: string;
  description: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  country: string | null;
  lat: number | null;
  lng: number | null;
  timezone: string;
  booking_mode: "auto" | "approve";
  lead_time_min: number;
  horizon_days: number;
  services: {
    id: string;
    name: string;
    description: string | null;
    duration_min: number;
    price_cents: number | null;
    currency: string;
  }[];
  hours: OpeningWindow[];
}

/** A published business with its active services and hours, or null. */
export async function getPublicBusiness(slug: string): Promise<PublicBusiness | null> {
  if (!SLUG_PATTERN.test(slug)) return null;
  const db = await database();
  const { rows } = await db.query<BusinessRow>(
    `select b.slug, b.name, b.category, b.description, b.phone, b.email, b.website,
            b.address, b.city, b.region, b.postal_code, b.country, b.lat, b.lng,
            b.timezone, b.booking_mode, b.lead_time_min, b.horizon_days,
            coalesce((select json_agg(json_build_object(
                        'id', s.id, 'name', s.name, 'description', s.description,
                        'duration_min', s.duration_min, 'price_cents', s.price_cents,
                        'currency', s.currency) order by s.sort_order, s.name)
                      from public.services s where s.business_id = b.id and s.active), '[]') as services,
            coalesce((select json_agg(json_build_object(
                        'weekday', w.weekday, 'opens', w.opens, 'closes', w.closes)
                        order by w.weekday, w.opens)
                      from public.weekly_hours w where w.business_id = b.id), '[]') as hours
       from public.businesses b
      where b.slug = $1 and b.published`,
    [slug],
  );
  const row = rows[0];
  if (!row) return null;

  return {
    slug: row.slug,
    name: cleanText(row.name, 100) ?? row.slug,
    category: row.category,
    description: cleanText(row.description, 1000),
    phone: cleanText(row.phone, 40),
    email: cleanText(row.email, 200),
    website: safeUrl(row.website),
    address: cleanText(row.address, 200),
    city: cleanText(row.city, 100),
    region: cleanText(row.region, 100),
    postalCode: cleanText(row.postal_code, 20),
    country: cleanText(row.country, 60),
    lat: row.lat,
    lng: row.lng,
    timezone: row.timezone,
    bookingMode: row.booking_mode,
    leadTimeMin: row.lead_time_min,
    horizonDays: row.horizon_days,
    services: row.services.map((service) => ({
      id: service.id,
      name: cleanText(service.name, 100) ?? "Service",
      description: cleanText(service.description, 500),
      durationMin: service.duration_min,
      priceCents: service.price_cents,
      currency: service.currency,
    })),
    hours: row.hours,
  };
}

/** Only http(s) links, so an owner can't publish a javascript: URL. */
function safeUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

interface RulesRow {
  timezone: string;
  lead_time_min: number;
  horizon_days: number;
  buffer_min: number;
  slot_step_min: number;
  duration_min: number;
  hours: OpeningWindow[];
  time_off: { start: string; end: string }[];
  busy: { start: string; end: string }[];
}

export interface SlotsResult {
  timezone: string;
  slots: Slot[];
}

/**
 * Open start times for one service on the local dates `from` to `to`, or null
 * when the business or service isn't bookable. Returns free slots only, never
 * who booked the others.
 */
export async function getSlots(
  slug: string,
  serviceId: string,
  range: { from: LocalDate; to: LocalDate },
  now = new Date(),
): Promise<SlotsResult | null> {
  if (!SLUG_PATTERN.test(slug)) return null;
  // Local dates span at most 14 hours either side of UTC: load a margin.
  const loadFrom = new Date(Date.parse(`${range.from}T00:00:00Z`) - DAY);
  const loadTo = new Date(Date.parse(`${range.to}T00:00:00Z`) + 2 * DAY);

  const db = await database();
  const { rows } = await db.query<RulesRow>(
    `select b.timezone, b.lead_time_min, b.horizon_days, b.buffer_min, b.slot_step_min, s.duration_min,
            coalesce((select json_agg(json_build_object('weekday', w.weekday, 'opens', w.opens, 'closes', w.closes))
                      from public.weekly_hours w where w.business_id = b.id), '[]') as hours,
            coalesce((select json_agg(json_build_object('start', t.starts_at, 'end', t.ends_at))
                      from public.time_off t
                     where t.business_id = b.id and t.starts_at < $4 and t.ends_at > $3), '[]') as time_off,
            coalesce((select json_agg(json_build_object('start', k.starts_at, 'end', k.blocked_until))
                      from public.bookings k
                     where k.business_id = b.id and k.status in ('pending', 'confirmed')
                       and k.starts_at < $4 and k.blocked_until > $3), '[]') as busy
       from public.businesses b
       join public.services s on s.business_id = b.id and s.id = $2 and s.active
      where b.slug = $1 and b.published`,
    [slug, serviceId, loadFrom, loadTo],
  );
  const row = rows[0];
  if (!row) return null;

  const toRange = (range: { start: string; end: string }) => ({
    start: new Date(range.start),
    end: new Date(range.end),
  });
  const slots = findSlots(
    {
      timezone: row.timezone,
      hours: row.hours,
      timeOff: row.time_off.map(toRange),
      busy: row.busy.map(toRange),
      durationMin: row.duration_min,
      bufferMin: row.buffer_min,
      stepMin: row.slot_step_min,
      leadTimeMin: row.lead_time_min,
      horizonDays: row.horizon_days,
    },
    range,
    now,
  );
  return { timezone: row.timezone, slots };
}

export interface BookingRequest {
  slug: string;
  serviceId: string;
  start: Date;
  customerName: string;
  customerContact: string;
  notes?: string | null;
  source: "web" | "agent";
  agentClient?: string | null;
  requestId?: string | null;
}

export interface Booking {
  id: string;
  confirmationCode: string;
  status: "pending" | "confirmed";
  serviceId: string;
  start: string;
  end: string;
  timezone: string;
}

export type BookingError =
  | "invalid_input"
  | "business_not_found"
  | "service_not_found"
  | "too_soon"
  | "too_far"
  | "outside_hours"
  | "closed"
  | "limit_reached"
  | "slot_taken";

export type BookingOutcome =
  | { ok: true; replayed: boolean; booking: Booking }
  | { ok: false; error: BookingError; message: string; alternatives?: Slot[] };

type BookSlotResult =
  | {
      ok: true;
      replayed: boolean;
      booking: {
        id: string;
        confirmation_code: string;
        status: "pending" | "confirmed";
        service_id: string;
        starts_at: string;
        ends_at: string;
      };
    }
  | { ok: false; error: BookingError; message: string };

/**
 * Books a slot through public.book_slot(), which re-checks every rule; the
 * exclusion constraint on bookings settles races. When the slot is gone, it
 * offers the nearest open times that day.
 */
export async function createBooking(request: BookingRequest): Promise<BookingOutcome> {
  const db = await database();
  const { rows } = await db.query<{ result: BookSlotResult; timezone: string | null }>(
    `select public.book_slot($1, $2, $3, $4, $5, $6, $7, $8, $9) as result,
            (select b.timezone from public.businesses b where b.slug = $1) as timezone`,
    [
      request.slug,
      request.serviceId,
      request.start,
      request.customerName,
      request.customerContact,
      request.notes ?? null,
      request.source,
      request.agentClient ?? null,
      request.requestId ?? null,
    ],
  );
  const { result, timezone } = rows[0];

  if (result.ok) {
    const zone = timezone ?? "UTC";
    const local = (iso: string) =>
      DateTime.fromISO(iso, { zone }).toISO({ suppressMilliseconds: true })!;
    return {
      ok: true,
      replayed: result.replayed,
      booking: {
        id: result.booking.id,
        confirmationCode: result.booking.confirmation_code,
        status: result.booking.status,
        serviceId: result.booking.service_id,
        start: local(result.booking.starts_at),
        end: local(result.booking.ends_at),
        timezone: zone,
      },
    };
  }

  if (result.error === "slot_taken" && timezone) {
    const date = DateTime.fromJSDate(request.start, { zone: timezone }).toISODate()!;
    const open = await getSlots(request.slug, request.serviceId, { from: date, to: addDays(date, 1) });
    return { ...result, alternatives: open ? nearestSlots(open.slots, request.start, 3) : [] };
  }
  return result;
}
