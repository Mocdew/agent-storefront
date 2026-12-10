import { DateTime } from "luxon";
import type { ReactNode } from "react";
import { assistantLabel } from "@/lib/assistants";
import type { PollState } from "@/lib/live-poller";

// How a list of bookings looks, shared by the owner dashboard and the
// read-only demo. It renders what it's given and fetches nothing.

export interface BookingItem {
  id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  customer_name: string;
  /** Left out in the demo, which doesn't show who booked. */
  customer_contact?: string | null;
  notes?: string | null;
  confirmation_code?: string | null;
  source: string;
  agent_client: string | null;
  services: { name: string } | null;
  /** A small label after the status, such as "Sample" in the demo. */
  tag?: string;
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

function contactHref(contact: string): string | null {
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) return `mailto:${contact}`;
  const digits = contact.replace(/[^+\d]/g, "");
  return digits.length >= 7 ? `tel:${digits}` : null;
}

/** Bookings grouped by day in the business's time zone. `actions` adds the owner's buttons to a booking. */
export function BookingDays<T extends BookingItem>({
  bookings,
  zone,
  fresh,
  actions,
}: {
  bookings: T[];
  zone: string;
  fresh: ReadonlySet<string>;
  actions?: (booking: T) => ReactNode;
}) {
  const days = new Map<string, T[]>();
  for (const booking of bookings) {
    const day = DateTime.fromISO(booking.starts_at, { zone }).toISODate()!;
    days.set(day, [...(days.get(day) ?? []), booking]);
  }

  return (
    <div className="space-y-6">
      {[...days.entries()].map(([day, list]) => (
        <div key={day}>
          <h3 className="text-sm font-semibold text-stone-700">{DateTime.fromISO(day, { zone }).toFormat("cccc, LLLL d")}</h3>
          <ul className="mt-2 divide-y divide-stone-200 border-y border-stone-200">
            {list.map((booking) => {
              const active = booking.status === "pending" || booking.status === "confirmed";
              const href = booking.customer_contact ? contactHref(booking.customer_contact) : null;
              const isNew = fresh.has(booking.id);
              const details = [
                booking.customer_contact ? (
                  href ? (
                    <a key="contact" href={href} className="underline-offset-2 hover:underline">
                      {booking.customer_contact}
                    </a>
                  ) : (
                    <span key="contact">{booking.customer_contact}</span>
                  )
                ) : null,
                booking.confirmation_code ? (
                  <span key="code" className="font-mono text-xs tracking-wider">
                    {booking.confirmation_code}
                  </span>
                ) : null,
                booking.source === "agent" ? (
                  <span key="source" title={booking.agent_client ?? undefined}>
                    via {assistantLabel(booking.agent_client)}
                  </span>
                ) : (
                  <span key="source">Booking page</span>
                ),
              ].filter(Boolean);
              return (
                <li
                  key={booking.id}
                  className={`grid gap-2 py-3 sm:grid-cols-[7rem_1fr_auto] ${active ? "" : "opacity-60"} ${
                    isNew ? "-mx-2 rounded-lg bg-teal-50 px-2" : ""
                  }`}
                >
                  <p className="text-sm font-medium tabular-nums">
                    {DateTime.fromISO(booking.starts_at, { zone }).toFormat("h:mm a")}
                    <span className="block text-xs font-normal text-stone-500">
                      to {DateTime.fromISO(booking.ends_at, { zone }).toFormat("h:mm a")}
                    </span>
                  </p>
                  <div className="min-w-0 text-sm">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>
                        <span className="font-medium">{booking.customer_name}</span>
                        {" · "}
                        {booking.services?.name ?? "Service"}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[booking.status] ?? ""}`}>
                        {STATUS_LABEL[booking.status] ?? booking.status}
                      </span>
                      {booking.source === "agent" && <AssistantBadge agentClient={booking.agent_client} />}
                      {booking.tag && (
                        <span className="rounded-full border border-stone-300 px-2 py-0.5 text-xs text-stone-600">{booking.tag}</span>
                      )}
                      {isNew && <span className="text-xs font-semibold text-teal-800 uppercase">New</span>}
                    </p>
                    <p className="mt-0.5 text-stone-600">
                      {details.map((item, index) => (
                        <span key={index}>
                          {index > 0 && " · "}
                          {item}
                        </span>
                      ))}
                    </p>
                    {booking.notes && <p className="mt-1 whitespace-pre-line text-stone-700">“{booking.notes}”</p>}
                  </div>
                  <div className="flex gap-2 sm:justify-end">{actions?.(booking)}</div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Marks a booking made through an AI assistant. */
export function AssistantBadge({ agentClient }: { agentClient: string | null }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-900"
      title={`Booked through an AI assistant: ${assistantLabel(agentClient)}`}
    >
      <svg viewBox="0 0 16 16" className="size-3" aria-hidden fill="currentColor">
        <path d="M8 1.5l1.4 3.6 3.6 1.4-3.6 1.4L8 11.5 6.6 7.9 3 6.5l3.6-1.4L8 1.5zM12.5 10l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z" />
      </svg>
      AI assistant
    </span>
  );
}

/** Whether the list is updating itself. */
export function LiveStatus({ state }: { state: PollState }) {
  if (state === "idle") {
    return (
      <span className="text-xs text-stone-500" role="status" title="Move the mouse or press a key to start again.">
        Updates paused while you’re away
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-stone-600" role="status" title="Checks for new bookings every 10 seconds.">
      <span className="relative flex size-2" aria-hidden>
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-teal-500 opacity-60 motion-reduce:animate-none" />
        <span className="relative inline-flex size-2 rounded-full bg-teal-600" />
      </span>
      Live
    </span>
  );
}
