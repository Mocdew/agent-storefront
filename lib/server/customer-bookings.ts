import "server-only";
import { DateTime } from "luxon";
import { cleanText } from "@/lib/text";
import { database } from "./db";

// A customer's own booking, for the manage page and the cancel_appointment
// tool. Customers reach a booking either with its manage link (a signed token
// for the booking id) or with its confirmation code plus the contact they
// booked with. Runs as amplify_admin, so callers decide who may see what.

export type BookingStatus = "pending" | "confirmed" | "cancelled" | "declined";

export interface CustomerBooking {
  id: string;
  confirmationCode: string;
  status: BookingStatus;
  /** ISO 8601 with the business's UTC offset. */
  start: string;
  end: string;
  timezone: string;
  /** The appointment hasn't started yet (judged by the database clock). */
  upcoming: boolean;
  customerName: string;
  /** For matching a cancellation request only: never shown back. */
  customerContact: string;
  source: "agent" | "web";
  business: {
    slug: string;
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    published: boolean;
  };
  service: {
    id: string;
    name: string;
    durationMin: number;
    priceCents: number | null;
    currency: string;
  };
}

interface Row {
  id: string;
  confirmation_code: string;
  status: BookingStatus;
  starts_at: Date;
  ends_at: Date;
  upcoming: boolean;
  customer_name: string;
  customer_contact: string;
  source: "agent" | "web";
  slug: string;
  business_name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  timezone: string;
  published: boolean;
  service_id: string;
  service_name: string;
  duration_min: number;
  price_cents: number | null;
  currency: string;
}

const SELECT = `
  select bk.id, bk.confirmation_code, bk.status, bk.starts_at, bk.ends_at, bk.starts_at > now() as upcoming,
         bk.customer_name, bk.customer_contact, bk.source,
         b.slug, b.name as business_name, b.phone, b.email, b.address, b.city, b.region, b.postal_code,
         b.timezone, b.published,
         s.id as service_id, s.name as service_name, s.duration_min, s.price_cents, s.currency
    from public.bookings bk
    join public.businesses b on b.id = bk.business_id
    join public.services s on s.id = bk.service_id`;

function toBooking(row: Row): CustomerBooking {
  const local = (instant: Date) =>
    DateTime.fromJSDate(instant, { zone: row.timezone }).toISO({ suppressMilliseconds: true })!;
  const address = [row.address, row.city, row.region, row.postal_code]
    .map((part) => cleanText(part, 200))
    .filter(Boolean)
    .join(", ");
  return {
    id: row.id,
    confirmationCode: row.confirmation_code,
    status: row.status,
    start: local(row.starts_at),
    end: local(row.ends_at),
    timezone: row.timezone,
    upcoming: row.upcoming,
    customerName: cleanText(row.customer_name, 100) ?? "",
    customerContact: row.customer_contact,
    source: row.source,
    business: {
      slug: row.slug,
      name: cleanText(row.business_name, 100) ?? row.slug,
      phone: cleanText(row.phone, 40),
      email: cleanText(row.email, 200),
      address: address || null,
      published: row.published,
    },
    service: {
      id: row.service_id,
      name: cleanText(row.service_name, 100) ?? "Service",
      durationMin: row.duration_min,
      priceCents: row.price_cents,
      currency: row.currency,
    },
  };
}

export async function getCustomerBooking(id: string): Promise<CustomerBooking | null> {
  const db = await database();
  const { rows } = await db.query<Row>(`${SELECT} where bk.id = $1`, [id]);
  return rows[0] ? toBooking(rows[0]) : null;
}

/** "abcd-2345" -> "ABCD2345": codes are read out and retyped, so ignore case, spaces and dashes. */
export function normalizeConfirmationCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, "");
}

export async function findBookingByCode(code: string): Promise<CustomerBooking | null> {
  const normalized = normalizeConfirmationCode(code);
  if (!/^[2-9A-HJ-NP-Z]{8}$/.test(normalized)) return null;
  const db = await database();
  const { rows } = await db.query<Row>(`${SELECT} where bk.confirmation_code = $1`, [normalized]);
  return rows[0] ? toBooking(rows[0]) : null;
}

export type CancelResult =
  | { ok: true; changed: boolean; booking: CustomerBooking }
  | { ok: false; error: "not_found" }
  | { ok: false; error: "already_started"; booking: CustomerBooking };

/**
 * Cancels a pending or confirmed booking that hasn't started. Cancelling one
 * that is already cancelled (or that the owner declined) changes nothing and
 * still succeeds, so a retry is safe.
 */
export async function cancelCustomerBooking(id: string): Promise<CancelResult> {
  const db = await database();
  const { rowCount } = await db.query(
    `update public.bookings set status = 'cancelled'
      where id = $1 and status in ('pending', 'confirmed') and starts_at > now()`,
    [id],
  );
  const booking = await getCustomerBooking(id);
  if (!booking) return { ok: false, error: "not_found" };
  if (rowCount === 1) return { ok: true, changed: true, booking };
  if (booking.status === "cancelled" || booking.status === "declined") return { ok: true, changed: false, booking };
  return { ok: false, error: "already_started", booking };
}
