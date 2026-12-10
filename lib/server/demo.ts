import "server-only";
import type { AssistantStatsRow } from "@/lib/assistants";
import { demoAssistantName, FEATURED_DEMO_SLUG, shortName } from "@/lib/demo";
import { cleanText } from "@/lib/text";
import { database } from "./db";

// Data for the public, read-only demo owner view (/demo, /api/demo). Runs as
// amplify_admin, so it reads demo businesses only, and returns customers as
// "First L." with no contact, note or confirmation code, and assistants only
// by names from a fixed list (demoAssistantName).

export interface DemoBusiness {
  slug: string;
  name: string;
  category: string;
  city: string | null;
  timezone: string;
  bookingMode: "auto" | "approve";
}

export interface DemoBooking {
  id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  customer_name: string;
  source: string;
  agent_client: string | null;
  services: { name: string } | null;
  /** Made by the demo itself rather than by a visitor. */
  sample: boolean;
}

export interface DemoView {
  business: DemoBusiness;
  bookings: DemoBooking[];
  stats: { assistants: AssistantStatsRow[]; allBookings: number };
}

export async function listDemoBusinesses(): Promise<DemoBusiness[]> {
  const db = await database();
  const { rows } = await db.query<{ slug: string; name: string; category: string; city: string | null; timezone: string; booking_mode: "auto" | "approve" }>(
    `select slug, name, category, city, timezone, booking_mode
       from public.businesses
      where is_demo and published
      order by created_at, slug`,
  );
  const list = rows.map((row) => ({
    slug: row.slug,
    name: cleanText(row.name, 100) ?? row.slug,
    category: row.category,
    city: cleanText(row.city, 100),
    timezone: row.timezone,
    bookingMode: row.booking_mode,
  }));
  // The featured one first: it's the one the home page sends visitors to.
  return list.sort((a, b) => Number(b.slug === FEATURED_DEMO_SLUG) - Number(a.slug === FEATURED_DEMO_SLUG));
}

export async function getDemoView(slug: string): Promise<DemoView | null> {
  const db = await database();
  const business = await db.query<{ id: string; slug: string; name: string; category: string; city: string | null; timezone: string; booking_mode: "auto" | "approve" }>(
    `select id, slug, name, category, city, timezone, booking_mode
       from public.businesses
      where slug = $1 and is_demo and published`,
    [slug],
  );
  const row = business.rows[0];
  if (!row) return null;

  const [bookings, stats, total] = await Promise.all([
    db.query<{
      id: string;
      starts_at: Date;
      ends_at: Date;
      status: string;
      customer_name: string;
      source: string;
      agent_client: string | null;
      service_name: string;
      sample: boolean;
    }>(
      `select bk.id, bk.starts_at, bk.ends_at, bk.status, bk.customer_name, bk.source, bk.agent_client,
              s.name as service_name, coalesce(bk.request_id like 'demo-sample-%', false) as sample
         from public.bookings bk
         join public.services s on s.id = bk.service_id
        where bk.business_id = $1 and bk.ends_at > now() - interval '12 hours'
        order by bk.starts_at
        limit 200`,
      [row.id],
    ),
    db.query<AssistantStatsRow>(
      `select agent_client, calls, availability_checks, bookings, last_seen_at
         from public.assistant_stats
        where business_id = $1`,
      [row.id],
    ),
    db.query<{ count: number }>(
      `select count(*)::int as count from public.bookings where business_id = $1 and created_at > now() - interval '30 days'`,
      [row.id],
    ),
  ]);

  return {
    business: {
      slug: row.slug,
      name: cleanText(row.name, 100) ?? row.slug,
      category: row.category,
      city: cleanText(row.city, 100),
      timezone: row.timezone,
      bookingMode: row.booking_mode,
    },
    bookings: bookings.rows.map((booking) => ({
      id: booking.id,
      starts_at: booking.starts_at.toISOString(),
      ends_at: booking.ends_at.toISOString(),
      status: booking.status,
      customer_name: shortName(cleanText(booking.customer_name, 100) ?? ""),
      source: booking.source,
      agent_client: demoAssistantName(booking.agent_client),
      services: { name: cleanText(booking.service_name, 100) ?? "Service" },
      sample: booking.sample,
    })),
    stats: {
      assistants: stats.rows.map((stat) => ({
        ...stat,
        agent_client: demoAssistantName(stat.agent_client) ?? "",
        last_seen_at: stat.last_seen_at ? new Date(stat.last_seen_at).toISOString() : null,
      })),
      allBookings: total.rows[0]?.count ?? 0,
    },
  };
}
