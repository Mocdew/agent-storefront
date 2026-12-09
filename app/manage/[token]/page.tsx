import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DateTime } from "luxon";
import { PRODUCT_NAME } from "@/lib/product";
import { getCustomerBooking, type CustomerBooking } from "@/lib/server/customer-bookings";
import { bookingIdFromToken, manageLinksConfigured } from "@/lib/server/manage-link";
import { formatClock, formatDuration, formatPrice } from "@/lib/text";

// A customer's own booking, opened from its manage link: the web form shows
// the link after booking, and book_appointment returns it as manage_url. The
// token in the link is signed (lib/manage-token.ts), so links can't be guessed
// from booking ids. Whoever holds the link can cancel, as with the link in a
// confirmation email, so the page shows nothing beyond the booking itself:
// not the contact it was booked with.

export const dynamic = "force-dynamic"; // always the booking's current status

export const metadata: Metadata = {
  title: "Your booking",
  robots: { index: false, follow: false },
  referrer: "no-referrer", // keep the token out of Referer headers
};

const RESULTS = {
  cancelled: { tone: "ok", text: "Your booking is cancelled. There's nothing else to do." },
  unchanged: { tone: "info", text: "This booking was already cancelled." },
  too_late: {
    tone: "warn",
    text: "This appointment has already started, so it can't be cancelled online. Contact the business instead.",
  },
  error: { tone: "warn", text: "We couldn't cancel the booking just now. Try again in a moment." },
} as const;

const TONES = {
  ok: "border-teal-200 bg-teal-50 text-teal-950",
  info: "border-stone-200 bg-white text-stone-800",
  warn: "border-amber-300 bg-amber-50 text-amber-950",
} as const;

function statusOf(booking: CustomerBooking): { label: string; detail: string | null; tone: keyof typeof TONES } {
  const name = booking.business.name;
  if (booking.status === "cancelled") return { label: "Cancelled", detail: null, tone: "info" };
  if (booking.status === "declined") {
    return { label: "Declined", detail: `${name} couldn't take this booking.`, tone: "warn" };
  }
  if (!booking.upcoming) return { label: "Past", detail: "This appointment has started or passed.", tone: "info" };
  if (booking.status === "pending") {
    return {
      label: "Waiting for confirmation",
      detail: `${name} confirms each booking by hand and will contact you.`,
      tone: "warn",
    };
  }
  return { label: "Confirmed", detail: null, tone: "ok" };
}

function cityOf(timeZone: string): string {
  return (timeZone.split("/").at(-1) ?? timeZone).replaceAll("_", " ");
}

function Unavailable({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-stone-50 px-5 py-16 text-stone-900">
      <div className="mx-auto max-w-xl">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-4 text-lg leading-relaxed text-stone-600">{children}</p>
      </div>
    </main>
  );
}

export default async function ManageBookingPage(props: PageProps<"/manage/[token]">) {
  const { token } = await props.params;
  const { result } = await props.searchParams;

  if (!manageLinksConfigured()) {
    return (
      <Unavailable title="Manage links are unavailable">
        Booking links can&apos;t be opened right now. To change or cancel a booking, contact the business and quote
        your confirmation code.
      </Unavailable>
    );
  }
  const bookingId = bookingIdFromToken(token);
  if (!bookingId) notFound();
  const booking = await getCustomerBooking(bookingId);
  if (!booking) notFound();

  const { business, service } = booking;
  const status = statusOf(booking);
  const banner = typeof result === "string" && result in RESULTS ? RESULTS[result as keyof typeof RESULTS] : null;
  const start = DateTime.fromISO(booking.start, { setZone: true });
  const end = DateTime.fromISO(booking.end, { setZone: true });
  const price = formatPrice(service.priceCents, service.currency);
  const cancellable = booking.upcoming && (booking.status === "pending" || booking.status === "confirmed");

  return (
    <main className="min-h-screen bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto max-w-2xl px-5 py-10">
          <p className="text-sm font-semibold tracking-wide text-teal-800 uppercase">Your booking</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
            {service.name} at {business.name}
          </h1>
        </div>
      </header>

      <div className="mx-auto max-w-2xl space-y-6 px-5 py-10">
        {banner && (
          <p role="status" className={`rounded-xl border p-4 ${TONES[banner.tone]}`}>
            {banner.text}
          </p>
        )}

        <section aria-labelledby="details-heading" className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="details-heading" className="text-lg font-semibold">
              Appointment
            </h2>
            <span className={`rounded-full border px-3 py-1 text-sm font-medium ${TONES[status.tone]}`}>{status.label}</span>
          </div>
          {status.detail && <p className="mt-2 text-stone-600">{status.detail}</p>}
          <dl className="mt-4 divide-y divide-stone-200 border-y border-stone-200 text-sm">
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-stone-600">When</dt>
              <dd className="text-right">
                {start.toFormat("cccc d LLLL yyyy")}
                <span className="block tabular-nums">
                  {formatClock(start.toFormat("HH:mm"))}–{formatClock(end.toFormat("HH:mm"))} ({cityOf(booking.timezone)} time)
                </span>
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-stone-600">Service</dt>
              <dd className="text-right">
                {service.name}, {formatDuration(service.durationMin)}
                {price && `, ${price}`}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-stone-600">Name</dt>
              <dd className="text-right">{booking.customerName}</dd>
            </div>
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-stone-600">Confirmation code</dt>
              <dd className="font-mono font-semibold tracking-[0.15em]">{booking.confirmationCode}</dd>
            </div>
          </dl>
        </section>

        <section aria-labelledby="business-heading" className="text-sm">
          <h2 id="business-heading" className="text-base font-semibold">
            {business.name}
          </h2>
          <address className="mt-2 space-y-1 text-stone-700 not-italic">
            {business.address && <p>{business.address}</p>}
            {business.phone && (
              <p>
                <a className="underline-offset-2 hover:underline" href={`tel:${business.phone.replace(/[^+\d]/g, "")}`}>
                  {business.phone}
                </a>
              </p>
            )}
            {business.email && (
              <p>
                <a className="underline-offset-2 hover:underline" href={`mailto:${business.email}`}>
                  {business.email}
                </a>
              </p>
            )}
          </address>
          {business.published && (
            <p className="mt-3">
              <Link href={`/b/${business.slug}`} className="font-medium text-teal-800 underline underline-offset-2">
                Book another appointment
              </Link>
            </p>
          )}
        </section>

        {cancellable && (
          <details className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
            <summary className="cursor-pointer font-medium">Cancel this booking</summary>
            <form method="post" action="/api/manage/cancel" className="mt-4">
              <input type="hidden" name="token" value={token} />
              <p className="text-sm text-stone-600">
                Cancelling is free until the appointment starts. {business.name} will see that you cancelled. To move
                the appointment, book the new time first, then cancel this one.
              </p>
              <button
                type="submit"
                className="mt-4 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
              >
                Yes, cancel my booking
              </button>
            </form>
          </details>
        )}
        {!booking.upcoming && (booking.status === "pending" || booking.status === "confirmed") && (
          <p className="text-sm text-stone-600">To change anything about this appointment, contact {business.name}.</p>
        )}
      </div>

      <footer className="border-t border-stone-200 py-8 text-center text-xs text-stone-500">
        Online booking by <Link href="/" className="underline underline-offset-2">{PRODUCT_NAME}</Link>
      </footer>
    </main>
  );
}
