"use client";

import { DateTime } from "luxon";
import { useCallback, useState } from "react";
import { backend, type BusinessRow } from "@/lib/backend-browser";
import { BookingDays, LiveStatus, type BookingItem } from "./bookings-view";
import { Button, dataErrorMessage, Notice, Section } from "./ui";
import { useBookingsFeed, type FeedLoad } from "./use-bookings-feed";

// Upcoming bookings, read with the owner's JWT: the bookings policy returns
// only this owner's rows. Owners can change a booking's status, nothing else.
// The list checks for new bookings every 10 seconds while the tab is visible
// and the owner is active (lib/live-poller.ts), and marks the ones that
// arrived since the page opened.

const COLUMNS =
  "id, starts_at, ends_at, status, customer_name, customer_contact, notes, confirmation_code, source, agent_client, services(name)";

interface Booking extends BookingItem {
  customer_contact: string;
  confirmation_code: string;
}

export function BookingsList({ business, onChange }: { business: BusinessRow; onChange?: () => void }) {
  const zone = business.timezone;
  const [busy, setBusy] = useState<string | null>(null);

  /** Bookings that end after 12 hours ago, so today's earlier ones still show. */
  const load = useCallback<FeedLoad<Booking>>(async () => {
    const { data, error } = await backend()
      .from("bookings")
      .select(COLUMNS)
      .eq("business_id", business.id)
      .gte("ends_at", DateTime.now().minus({ hours: 12 }).toUTC().toISO()!)
      .order("starts_at")
      .limit(200);
    return error ? { error: dataErrorMessage(error) } : { data: data as unknown as Booking[] };
  }, [business.id]);

  const feed = useBookingsFeed(business.id, load, onChange);

  async function setStatus(booking: Booking, status: "confirmed" | "declined" | "cancelled") {
    if (status !== "confirmed") {
      const verb = status === "declined" ? "Decline" : "Cancel";
      if (!window.confirm(`${verb} ${booking.customer_name}'s booking? Let them know: they aren't told automatically yet.`)) {
        return;
      }
    }
    setBusy(booking.id);
    const { data, error } = await backend()
      .from("bookings")
      .update({ status })
      .eq("id", booking.id)
      .select("id, status");
    setBusy(null);
    if (error || !data?.length) {
      feed.setError(error ? dataErrorMessage(error) : "That booking wasn't changed. Refresh and try again.");
      return;
    }
    feed.setBookings((list) => (list ?? []).map((item) => (item.id === booking.id ? { ...item, status } : item)));
    onChange?.();
  }

  return (
    <Section
      id="bookings"
      title="Upcoming bookings"
      description={`Times in ${zone.replaceAll("_", " ")} time.`}
      actions={
        <div className="flex items-center gap-3">
          <LiveStatus state={feed.live} />
          <Button variant="secondary" onClick={() => void feed.refresh()}>
            Refresh
          </Button>
        </div>
      }
    >
      <p className="sr-only" aria-live="polite">
        {feed.announcement}
      </p>
      {feed.error && <Notice tone="error">{feed.error}</Notice>}
      {!feed.bookings && !feed.error && <p className="text-sm text-stone-500">Loading bookings…</p>}
      {feed.bookings && feed.bookings.length === 0 && (
        <p className="text-sm text-stone-600">
          No upcoming bookings yet. {business.published ? "Share your booking page to get the first one." : "Publish your page to start taking them."}
        </p>
      )}
      {feed.bookings && (
        <BookingDays
          bookings={feed.bookings}
          zone={zone}
          fresh={feed.fresh}
          actions={(booking) => (
            <>
              {booking.status === "pending" && (
                <>
                  <Button onClick={() => setStatus(booking, "confirmed")} disabled={busy === booking.id}>
                    Confirm
                  </Button>
                  <Button variant="secondary" onClick={() => setStatus(booking, "declined")} disabled={busy === booking.id}>
                    Decline
                  </Button>
                </>
              )}
              {booking.status === "confirmed" && (
                <Button variant="quiet" onClick={() => setStatus(booking, "cancelled")} disabled={busy === booking.id}>
                  Cancel
                </Button>
              )}
            </>
          )}
        />
      )}
    </Section>
  );
}
