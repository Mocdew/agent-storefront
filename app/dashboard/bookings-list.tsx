"use client";

import { DateTime } from "luxon";
import { useEffect, useState } from "react";
import { backend, type BusinessRow } from "@/lib/backend-browser";
import { Button, dataErrorMessage, Notice, Section } from "./ui";

// Upcoming bookings, read with the owner's JWT: the bookings policy returns
// only this owner's rows. Owners can change a booking's status, nothing else.

const COLUMNS =
  "id, starts_at, ends_at, status, customer_name, customer_contact, notes, confirmation_code, source, agent_client, services(name)";

interface Booking {
  id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  customer_name: string;
  customer_contact: string;
  notes: string | null;
  confirmation_code: string;
  source: string;
  agent_client: string | null;
  services: { name: string } | null;
}

const STATUS_STYLE: Record<string, string> = {
  confirmed: "bg-teal-100 text-teal-900",
  pending: "bg-amber-100 text-amber-900",
  cancelled: "bg-stone-200 text-stone-700",
  declined: "bg-stone-200 text-stone-700",
};

const STATUS_LABEL: Record<string, string> = {
  confirmed: "Confirmed",
  pending: "Waiting for you",
  cancelled: "Cancelled",
  declined: "Declined",
};

/** Bookings that end after 12 hours ago, so today's earlier ones still show. */
function fetchUpcoming(businessId: string) {
  return backend()
    .from("bookings")
    .select(COLUMNS)
    .eq("business_id", businessId)
    .gte("ends_at", DateTime.now().minus({ hours: 12 }).toUTC().toISO()!)
    .order("starts_at")
    .limit(200);
}

function contactHref(contact: string): string | null {
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) return `mailto:${contact}`;
  const digits = contact.replace(/[^+\d]/g, "");
  return digits.length >= 7 ? `tel:${digits}` : null;
}

export function BookingsList({ business }: { business: BusinessRow }) {
  const zone = business.timezone;
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function refresh() {
    const { data, error } = await fetchUpcoming(business.id);
    setError(error ? dataErrorMessage(error) : null);
    if (!error) setBookings(data as unknown as Booking[]);
  }

  useEffect(() => {
    let active = true;
    fetchUpcoming(business.id).then(({ data, error }) => {
      if (!active) return;
      if (error) setError(dataErrorMessage(error));
      else setBookings(data as unknown as Booking[]);
    });
    return () => {
      active = false;
    };
  }, [business.id]);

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
      setError(error ? dataErrorMessage(error) : "That booking wasn't changed. Refresh and try again.");
      return;
    }
    setBookings((list) => (list ?? []).map((item) => (item.id === booking.id ? { ...item, status } : item)));
  }

  const days = new Map<string, Booking[]>();
  for (const booking of bookings ?? []) {
    const day = DateTime.fromISO(booking.starts_at, { zone }).toISODate()!;
    days.set(day, [...(days.get(day) ?? []), booking]);
  }

  return (
    <Section
      id="bookings"
      title="Upcoming bookings"
      description={`Times in ${zone.replaceAll("_", " ")} time.`}
      actions={
        <Button variant="secondary" onClick={() => void refresh()}>
          Refresh
        </Button>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {!bookings && !error && <p className="text-sm text-stone-500">Loading bookings…</p>}
      {bookings && bookings.length === 0 && (
        <p className="text-sm text-stone-600">
          No upcoming bookings yet. {business.published ? "Share your booking page to get the first one." : "Publish your page to start taking them."}
        </p>
      )}
      <div className="space-y-6">
        {[...days.entries()].map(([day, list]) => (
          <div key={day}>
            <h3 className="text-sm font-semibold text-stone-700">
              {DateTime.fromISO(day, { zone }).toFormat("cccc, LLLL d")}
            </h3>
            <ul className="mt-2 divide-y divide-stone-200 border-y border-stone-200">
              {list.map((booking) => {
                const live = booking.status === "pending" || booking.status === "confirmed";
                const href = contactHref(booking.customer_contact);
                return (
                  <li key={booking.id} className={`grid gap-2 py-3 sm:grid-cols-[7rem_1fr_auto] ${live ? "" : "opacity-60"}`}>
                    <p className="text-sm font-medium tabular-nums">
                      {DateTime.fromISO(booking.starts_at, { zone }).toFormat("h:mm a")}
                      <span className="block text-xs font-normal text-stone-500">
                        to {DateTime.fromISO(booking.ends_at, { zone }).toFormat("h:mm a")}
                      </span>
                    </p>
                    <div className="min-w-0 text-sm">
                      <p>
                        <span className="font-medium">{booking.customer_name}</span>
                        {" · "}
                        {booking.services?.name ?? "Service"}
                        <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[booking.status] ?? ""}`}>
                          {STATUS_LABEL[booking.status] ?? booking.status}
                        </span>
                      </p>
                      <p className="mt-0.5 text-stone-600">
                        {href ? (
                          <a href={href} className="underline-offset-2 hover:underline">
                            {booking.customer_contact}
                          </a>
                        ) : (
                          booking.customer_contact
                        )}
                        {" · "}
                        <span className="font-mono text-xs tracking-wider">{booking.confirmation_code}</span>
                        {" · "}
                        {booking.source === "agent" ? `AI assistant${booking.agent_client ? ` (${booking.agent_client})` : ""}` : "Booking page"}
                      </p>
                      {booking.notes && <p className="mt-1 whitespace-pre-line text-stone-700">“{booking.notes}”</p>}
                    </div>
                    <div className="flex gap-2 sm:justify-end">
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
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}
