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
import { CATEGORIES } from "@/lib/categories";
import { cleanText, SLUG_PATTERN } from "@/lib/text";
import { database } from "./db";

// What the public booking page, the booking API and the MCP tools read and
// write. Everything here runs as amplify_admin, so each function returns only
// what may be public: never other customers' bookings.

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
  /** A demo business (scripts/demo-seed.sql): bookings there are practice. */
  isDemo?: boolean;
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
  is_demo: boolean;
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
            b.timezone, b.booking_mode, b.lead_time_min, b.horizon_days, b.is_demo,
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
    isDemo: row.is_demo,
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
  | "slot_taken"
  /** The request_id already booked here for a different contact. */
  | "request_id_reused";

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

// ---- Directory search (the find_businesses MCP tool) ----

export interface BusinessSearch {
  /** What the customer wants, in their words: "skin fade", "math tutor". Empty lists everything that fits the filters. */
  query?: string | null;
  /** Matched against the business's city, forgiving small typos. */
  city?: string | null;
  /** Only businesses with a map location within `radiusKm` of this point. */
  near?: { lat: number; lng: number } | null;
  radiusKm?: number;
  /** Only businesses with opening hours on this local date, and not closed all day. */
  date?: LocalDate | null;
  /** Only this business: a business's own MCP endpoint searches just itself. */
  slug?: string | null;
  limit?: number;
}

export interface MatchedService extends PublicService {
  matchesQuery: boolean;
}

export interface BusinessMatch {
  slug: string;
  name: string;
  category: string;
  description: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  timezone: string;
  bookingMode: "auto" | "approve";
  distanceKm: number | null;
  /** For matching the business against map data (lib/nearby.ts). */
  phone: string | null;
  lat: number | null;
  lng: number | null;
  /** Services matching the query first, at most five. */
  services: MatchedService[];
  /** A demo business (scripts/demo-seed.sql): bookings there are practice. */
  isDemo: boolean;
}

/** A business or service counts as a match when the query's words score this on average (pg_trgm word similarity). */
const MATCH_SCORE = 0.5;

// Words that say nothing about the service. Assistants are told to leave
// places and times out of `query`, but some don't.
const STOP_WORDS = new Set(
  (
    "a an the and or in at on near nearby around close me my i for of to with by from book booking appointment " +
    "appointments find need want looking some any please available open today tomorrow tonight this next week " +
    "weekend morning afternoon evening monday tuesday wednesday thursday friday saturday sunday"
  ).split(" "),
);

/** "Skin fade near me, Saturday" -> ["skin", "fade"]. */
export function searchWords(query: string | null | undefined): string[] {
  const words = (query ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 2 && !STOP_WORDS.has(word));
  return [...new Set(words)].slice(0, 8);
}

interface MatchRow {
  slug: string;
  name: string;
  category: string;
  description: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  timezone: string;
  booking_mode: "auto" | "approve";
  distance_km: number | null;
  phone: string | null;
  lat: number | null;
  lng: number | null;
  is_demo: boolean;
  services: {
    id: string;
    name: string;
    description: string | null;
    duration_min: number;
    price_cents: number | null;
    currency: string;
    score: number;
  }[];
}

/**
 * Published businesses matching a search, best first, at most 10, real ones
 * before demo ones. Each word of
 * the query is scored against the business's name, category, city and
 * description and its services' names, tags and descriptions (pg_trgm, so
 * "fades" still finds "Skin Fade"); a business matches when its words score
 * MATCH_SCORE on average.
 */
export async function findBusinesses(search: BusinessSearch): Promise<BusinessMatch[]> {
  const words = searchWords(search.query);
  const city = search.city?.split(",")[0]?.trim().toLowerCase() || null;
  const limit = Math.min(Math.max(search.limit ?? 10, 1), 10);

  const db = await database();
  const { rows } = await db.query<MatchRow>(
    `with words as (
       select w from unnest($1::text[]) as w
     ),
     cats as (
       select c.value, c.label from unnest($2::text[], $3::text[]) as c(value, label)
     ),
     candidates as (
       select b.id, b.slug, b.name, b.category, b.description, b.city, b.region, b.country, b.timezone,
              b.booking_mode, b.is_demo, b.phone, b.lat, b.lng,
              case when $5::float8 is null or b.lat is null or b.lng is null then null
                   else 2 * 6371 * asin(sqrt(
                          power(sin(radians(b.lat - $5::float8) / 2), 2) +
                          cos(radians($5::float8)) * cos(radians(b.lat)) *
                          power(sin(radians(b.lng - $6::float8) / 2), 2)))
              end as distance_km,
              lower(concat_ws(' ', b.name, c.label, replace(b.category, '-', ' '), b.city, b.region)) as profile_text,
              lower(coalesce(b.description, '')) as description_text
         from public.businesses b
         left join cats c on c.value = b.category
        where b.published
          and ($11::text is null or b.slug = $11::text)
          and ($4::text is null
               or lower(btrim(b.city)) = $4::text
               or extensions.similarity(lower(coalesce(b.city, '')), $4::text) >= 0.5)
          and ($8::date is null or (
               exists (select 1 from public.weekly_hours h
                        where h.business_id = b.id and h.weekday = extract(dow from $8::date))
               and not exists (select 1 from public.time_off t
                                where t.business_id = b.id
                                  and t.starts_at <= ($8::date::timestamp at time zone b.timezone)
                                  and t.ends_at >= (($8::date + 1)::timestamp at time zone b.timezone))))
     ),
     services as (
       select s.business_id, s.id, s.name, s.description, s.duration_min, s.price_cents, s.currency, s.sort_order,
              lower(s.name) as name_text,
              lower(array_to_string(s.tags, ' ')) as tags_text,
              lower(coalesce(s.description, '')) as description_text
         from public.services s
        where s.active and s.business_id in (select id from candidates)
     ),
     service_scores as (
       select s.*,
              coalesce((select avg(greatest(extensions.word_similarity(w.w, s.name_text),
                                            extensions.word_similarity(w.w, s.tags_text),
                                            0.8 * extensions.word_similarity(w.w, s.description_text)))
                          from words w), 0) as score
         from services s
     ),
     business_scores as (
       select c.*,
              coalesce((select avg(greatest(
                          extensions.word_similarity(w.w, c.profile_text),
                          0.6 * extensions.word_similarity(w.w, c.description_text),
                          coalesce((select max(greatest(extensions.word_similarity(w.w, s.name_text),
                                                        extensions.word_similarity(w.w, s.tags_text),
                                                        0.8 * extensions.word_similarity(w.w, s.description_text)))
                                      from services s where s.business_id = c.id), 0)))
                          from words w), 0) as score
         from candidates c
     )
     select bs.slug, bs.name, bs.category, bs.description, bs.city, bs.region, bs.country, bs.timezone,
            bs.booking_mode, bs.distance_km, bs.is_demo, bs.phone, bs.lat, bs.lng,
            coalesce((select json_agg(json_build_object(
                        'id', ss.id, 'name', ss.name, 'description', ss.description,
                        'duration_min', ss.duration_min, 'price_cents', ss.price_cents,
                        'currency', ss.currency, 'score', ss.score)
                        -- Matching services first, best first; the rest in the owner's order, so the
                        -- first is the business's main service rather than a near miss.
                        order by (ss.score >= $10::float8) desc,
                                 case when ss.score >= $10::float8 then ss.score end desc nulls last,
                                 ss.sort_order, ss.name)
                      from service_scores ss where ss.business_id = bs.id), '[]') as services
       from business_scores bs
      where (cardinality($1::text[]) = 0 or bs.score >= $10::float8)
        and ($5::float8 is null or bs.distance_km <= $7::float8)
      order by bs.is_demo, bs.score desc, bs.distance_km nulls last, bs.name
      limit $9`,
    [
      words,
      CATEGORIES.map((category) => category.value),
      CATEGORIES.map((category) => category.label),
      city,
      search.near?.lat ?? null,
      search.near?.lng ?? null,
      search.radiusKm ?? 25,
      search.date ?? null,
      limit,
      MATCH_SCORE,
      search.slug ?? null,
    ],
  );

  return rows.map((row) => ({
    slug: row.slug,
    name: cleanText(row.name, 100) ?? row.slug,
    category: row.category,
    description: cleanText(row.description, 300),
    city: cleanText(row.city, 100),
    region: cleanText(row.region, 100),
    country: cleanText(row.country, 60),
    timezone: row.timezone,
    bookingMode: row.booking_mode,
    distanceKm: row.distance_km == null ? null : Math.round(row.distance_km * 10) / 10,
    phone: row.phone,
    lat: row.lat,
    lng: row.lng,
    services: row.services.slice(0, 5).map((service) => ({
      id: service.id,
      name: cleanText(service.name, 100) ?? "Service",
      description: cleanText(service.description, 300),
      durationMin: service.duration_min,
      priceCents: service.price_cents,
      currency: service.currency,
      matchesQuery: words.length > 0 && service.score >= MATCH_SCORE,
    })),
    isDemo: row.is_demo,
  }));
}
