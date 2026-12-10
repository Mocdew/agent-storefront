import "server-only";
import { assistantLabel } from "@/lib/assistants";
import { signCalendarToken, verifyCalendarToken, type CalendarFeedRef } from "@/lib/calendar-token";
import { buildCalendar, type CalendarEvent } from "@/lib/ics";
import { MCP_SERVER_NAME, PRODUCT_NAME } from "@/lib/product";
import { cleanText } from "@/lib/text";
import { database } from "./db";
import { siteUrl } from "./site";

// The owner's calendar feed: /calendar/<token>.ics lists the business's live
// bookings, from 30 days back, for Google or Apple Calendar to subscribe to.
// The token is signed with MANAGE_LINK_SECRET under its own label (see
// lib/calendar-token.ts), so rotating that secret retires calendar links too.
// Runs as amplify_admin: only a valid token for the current version gets the
// business's rows.

function secret(): string | null {
  const value = process.env.MANAGE_LINK_SECRET;
  return value && value.length >= 32 ? value : null;
}

export function calendarFeedsConfigured(): boolean {
  return secret() != null;
}

export interface FeedState {
  on: boolean;
  /** The link while the feed is on. */
  url: string | null;
}

function feedUrl(ref: CalendarFeedRef, origin: string | null): string | null {
  const key = secret();
  const base = siteUrl() ?? origin?.replace(/\/+$/, "");
  return key && base ? `${base}/calendar/${signCalendarToken(ref, key)}.ics` : null;
}

export function feedState(businessId: string, row: { calendar_feed_on: boolean; calendar_feed_version: number }, origin: string | null): FeedState {
  return {
    on: row.calendar_feed_on,
    url: row.calendar_feed_on ? feedUrl({ businessId, version: row.calendar_feed_version }, origin) : null,
  };
}

/** Turns the feed on with a new link (the old one stops working), or off. */
export async function changeFeed(businessId: string, on: boolean, origin: string | null): Promise<FeedState> {
  const db = await database();
  const { rows } = await db.query<{ calendar_feed_on: boolean; calendar_feed_version: number }>(
    `update public.businesses
        set calendar_feed_version = calendar_feed_version + 1, calendar_feed_on = $2
      where id = $1
      returning calendar_feed_on, calendar_feed_version`,
    [businessId, on],
  );
  if (!rows[0]) throw new Error("No such business.");
  return feedState(businessId, rows[0], origin);
}

/** A token's business and version, checked by signature only (no database). */
export function feedRefFromToken(token: string): CalendarFeedRef | null {
  const key = secret();
  return key ? verifyCalendarToken(token, key) : null;
}

interface BusinessRow {
  name: string;
  timezone: string;
  address: string | null;
  city: string | null;
  region: string | null;
}

interface BookingRow {
  id: string;
  starts_at: Date;
  ends_at: Date;
  status: "pending" | "confirmed";
  customer_name: string;
  customer_contact: string;
  notes: string | null;
  confirmation_code: string;
  source: "agent" | "web";
  agent_client: string | null;
  service_name: string;
}

/** The feed's iCalendar text, or null when the link was replaced or turned off. */
export async function renderFeed(ref: CalendarFeedRef, now = new Date()): Promise<string | null> {
  const db = await database();
  const business = await db.query<BusinessRow>(
    `select name, timezone, address, city, region
       from public.businesses
      where id = $1 and calendar_feed_on and calendar_feed_version = $2`,
    [ref.businessId, ref.version],
  );
  const row = business.rows[0];
  if (!row) return null;

  const { rows } = await db.query<BookingRow>(
    `select bk.id, bk.starts_at, bk.ends_at, bk.status, bk.customer_name, bk.customer_contact, bk.notes,
            bk.confirmation_code, bk.source, bk.agent_client, s.name as service_name
       from public.bookings bk
       join public.services s on s.id = bk.service_id
      where bk.business_id = $1
        and bk.status in ('pending', 'confirmed')
        and bk.ends_at > now() - interval '30 days'
      order by bk.starts_at
      limit 2000`,
    [ref.businessId],
  );

  const name = cleanText(row.name, 100) ?? "Bookings";
  const location = [row.address, row.city, row.region].map((part) => cleanText(part, 200)).filter(Boolean).join(", ");
  const dashboard = siteUrl() ? `${siteUrl()}/dashboard` : null;
  const events: CalendarEvent[] = rows.map((booking) => {
    const customer = cleanText(booking.customer_name, 100) ?? "Customer";
    const service = cleanText(booking.service_name, 100) ?? "Booking";
    const pending = booking.status === "pending";
    const description = [
      pending ? `Waiting for you to confirm${dashboard ? `: ${dashboard}` : "."}` : null,
      `Customer: ${customer}`,
      `Contact: ${cleanText(booking.customer_contact, 200) ?? ""}`,
      booking.notes ? `Notes: ${cleanText(booking.notes, 500)}` : null,
      `Confirmation code: ${booking.confirmation_code}`,
      booking.source === "agent"
        ? `Booked through an AI assistant (${assistantLabel(booking.agent_client)})`
        : "Booked on your booking page",
    ].filter(Boolean);
    return {
      uid: `${booking.id}@${MCP_SERVER_NAME}`,
      start: booking.starts_at,
      end: booking.ends_at,
      summary: `${pending ? "[Unconfirmed] " : ""}${service}: ${customer}`,
      description: description.join("\n"),
      location: location || undefined,
      status: pending ? "TENTATIVE" : "CONFIRMED",
    };
  });

  return buildCalendar({
    productId: `-//${PRODUCT_NAME}//Bookings//EN`,
    name: `${name} bookings`,
    timezone: row.timezone,
    refreshMinutes: 60,
    now,
    events,
  });
}
