"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { mergeAssistantStats, type AssistantStatsRow } from "@/lib/assistants";
import { categoryLabel } from "@/lib/categories";
import { FEATURED_DEMO_SLUG } from "@/lib/demo";
import { businessMcpPath, DIRECTORY_MCP_PATH } from "@/lib/mcp/scope";
import { PRODUCT_NAME } from "@/lib/product";
import { AssistantStatsView } from "../dashboard/assistant-stats";
import { BookingDays, LiveStatus, type BookingItem } from "../dashboard/bookings-view";
import { Notice, Section, useOrigin } from "../dashboard/ui";
import { useBookingsFeed, type FeedLoad } from "../dashboard/use-bookings-feed";

// The read-only owner view of the demo businesses. It polls /api/demo/<slug>
// like the real dashboard polls the Data API (every 10 seconds while the tab
// is visible and someone is active), so a booking made on the demo page, or
// through an assistant, shows up here with its badge.

interface DemoBusiness {
  slug: string;
  name: string;
  category: string;
  city: string | null;
  timezone: string;
  bookingMode: "auto" | "approve";
}

interface DemoBooking extends BookingItem {
  sample: boolean;
}

interface DemoStats {
  assistants: AssistantStatsRow[];
  allBookings: number;
}

export function DemoOwnerView() {
  const origin = useOrigin();
  const [businesses, setBusinesses] = useState<DemoBusiness[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/demo")
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then(
        (body: { businesses: DemoBusiness[] }) => {
          if (!active) return;
          setBusinesses(body.businesses);
          const asked = new URLSearchParams(window.location.search).get("b");
          const first =
            body.businesses.find((business) => business.slug === asked) ??
            body.businesses.find((business) => business.slug === FEATURED_DEMO_SLUG) ??
            body.businesses[0];
          setSelected(first?.slug ?? null);
        },
        () => active && setListError("The demo couldn't be loaded. Try again in a moment."),
      );
    return () => {
      active = false;
    };
  }, []);

  const business = businesses?.find((item) => item.slug === selected) ?? null;

  function choose(slug: string) {
    setSelected(slug);
    const url = new URL(window.location.href);
    url.searchParams.set("b", slug);
    window.history.replaceState(null, "", url);
  }

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-3">
          <Link href="/" className="text-sm font-semibold tracking-wide text-teal-800 uppercase">
            {PRODUCT_NAME}
          </Link>
          <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">
            Demo · read-only
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-5 py-8">
        <div>
          <p className="text-sm font-semibold tracking-wide text-teal-800 uppercase">The owner’s view</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-balance">
            See bookings arrive, from people and from their AI assistants.
          </h1>
          <p className="mt-3 max-w-2xl text-stone-600">
            These businesses are made up. Book one of them yourself, on its page or through your AI assistant, and watch it
            appear here within a few seconds. Bookings marked Sample come with the demo; customers show as first name and
            initial, and nothing you enter is shown here beyond that.
          </p>
        </div>

        {listError && <Notice tone="error">{listError}</Notice>}
        {businesses && businesses.length === 0 && <Notice>No demo businesses are set up on this site yet.</Notice>}

        {businesses && businesses.length > 0 && (
          <nav aria-label="Demo businesses" className="flex flex-wrap gap-2">
            {businesses.map((item) => (
              <button
                key={item.slug}
                type="button"
                onClick={() => choose(item.slug)}
                aria-pressed={item.slug === selected}
                className={`rounded-lg border px-3 py-2 text-left text-sm ${
                  item.slug === selected
                    ? "border-teal-800 bg-teal-800 text-white"
                    : "border-stone-300 bg-white text-stone-800 hover:border-stone-400"
                }`}
              >
                <span className="block font-medium">{item.name}</span>
                <span className={`block text-xs ${item.slug === selected ? "text-teal-100" : "text-stone-500"}`}>
                  {categoryLabel(item.category)}
                  {item.city ? ` · ${item.city}` : ""}
                </span>
              </button>
            ))}
          </nav>
        )}

        {business && (
          <section aria-labelledby="try-heading" className="rounded-xl border border-violet-200 bg-violet-50 p-5">
            <h2 id="try-heading" className="text-base font-semibold text-violet-950">
              Try it: make a booking, then come back
            </h2>
            <div className="mt-3 grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <p className="font-medium">On the booking page</p>
                <p className="mt-1 text-stone-700">No sign-up. Use any name and an @example.com email.</p>
                <a
                  href={`/b/${business.slug}`}
                  target="_blank"
                  rel="noopener"
                  className="mt-3 inline-block rounded-lg bg-teal-800 px-3.5 py-2 font-medium text-white hover:bg-teal-900"
                >
                  Book at {business.name} ↗
                </a>
              </div>
              <div>
                <p className="font-medium">Through your AI assistant</p>
                <p className="mt-1 text-stone-700">
                  Add {business.name}’s own connector (in Claude: Customize, Connectors, Add custom connector, no
                  sign-in), then ask: “Book me an appointment at {business.name.replace(/ \(Demo\)$/, "")}.”
                </p>
                {origin && (
                  <>
                    <p className="mt-2 rounded-md bg-white px-2 py-1.5 font-mono text-xs break-all text-stone-800">
                      {origin}
                      {businessMcpPath(business.slug)}
                    </p>
                    <p className="mt-2 text-xs text-stone-600">
                      One connector for every business, demos included:{" "}
                      <span className="font-mono break-all">
                        {origin}
                        {DIRECTORY_MCP_PATH}
                      </span>
                    </p>
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        {business && <DemoBusinessPanel key={business.slug} business={business} />}

        <p className="pt-4 text-center text-sm text-stone-600">
          Want this for your own business?{" "}
          <Link href="/login?mode=sign-up" className="font-medium text-teal-800 underline underline-offset-2">
            Create your booking page
          </Link>
          .
        </p>
      </main>
    </div>
  );
}

/** One demo business's bookings and stats, polled while someone watches. Keyed by slug, so switching starts afresh. */
function DemoBusinessPanel({ business }: { business: DemoBusiness }) {
  const [stats, setStats] = useState<DemoStats | null>(null);

  const load = useCallback<FeedLoad<DemoBooking>>(async () => {
    try {
      const response = await fetch(`/api/demo/${business.slug}`);
      if (!response.ok) return { error: "The bookings couldn't be loaded just now. They'll try again in a moment." };
      const body = (await response.json()) as { bookings: DemoBooking[]; stats: DemoStats };
      setStats(body.stats);
      return { data: body.bookings.map((booking) => ({ ...booking, tag: booking.sample ? "Sample" : undefined })) };
    } catch {
      return { error: "Can't reach the server. Check your connection." };
    }
  }, [business.slug]);

  const feed = useBookingsFeed(business.slug, load);

  return (
    <>
      <Section
        id="bookings"
        title="Upcoming bookings"
        description={`${business.name} · times in ${business.timezone.replaceAll("_", " ")} time${
          business.bookingMode === "approve" ? " · new bookings wait for the owner to confirm them" : ""
        }.`}
        actions={<LiveStatus state={feed.live} />}
      >
        <p className="sr-only" aria-live="polite">
          {feed.announcement}
        </p>
        {feed.error && <Notice tone="error">{feed.error}</Notice>}
        {!feed.bookings && !feed.error && <p className="text-sm text-stone-500">Loading bookings…</p>}
        {feed.bookings && feed.bookings.length === 0 && (
          <p className="text-sm text-stone-600">No upcoming bookings. Make the first one.</p>
        )}
        {feed.bookings && <BookingDays bookings={feed.bookings} zone={business.timezone} fresh={feed.fresh} />}
      </Section>

      {stats && (
        <Section
          id="assistants"
          title="AI assistants"
          description="Assistants that asked about this business or booked with it, in the last 30 days."
        >
          <AssistantStatsView
            totals={{ assistants: mergeAssistantStats(stats.assistants), allBookings: stats.allBookings }}
          />
        </Section>
      )}
    </>
  );
}
