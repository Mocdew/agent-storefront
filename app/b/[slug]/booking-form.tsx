"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import type { Slot } from "@/lib/availability";
import type { Booking, PublicService } from "@/lib/server/storefront";
import { formatDuration, formatPrice } from "@/lib/text";

// The booking form on /b/[slug]. The page around it is prerendered, so
// everything that depends on today's date (the day picker, open times) is
// worked out in the browser, in the business's time zone, never the visitor's.
//
// A link from the customer search (/search) can pick the service, day and
// time: /b/<slug>?service=<id>&date=YYYY-MM-DD&time=HH:mm. Those picks are
// read in the browser too (reading them on the server would render every
// visit), and they hold until the visitor changes anything.

type LocalDate = string; // "YYYY-MM-DD"

interface BookingFormProps {
  slug: string;
  businessName: string;
  timezone: string;
  services: PublicService[];
  openWeekdays: number[];
  horizonDays: number;
  bookingMode: "auto" | "approve";
}

type SlotsState = { status: "ready"; slots: Slot[] } | { status: "error"; message: string };

type Outcome =
  | { kind: "booked"; booking: Booking; manageUrl: string | null }
  | { kind: "failed"; message: string; alternatives: Slot[] };

/** Errors after which the picked time can't be booked: pick another. */
const SLOT_ERRORS = new Set(["slot_taken", "too_soon", "too_far", "outside_hours", "closed"]);

const FRIENDLY: Record<string, string> = {
  slot_taken: "Someone booked that time a moment ago.",
  too_soon: "That time is too soon to book now. Pick a later time.",
  too_far: "That time is too far ahead to book yet.",
  outside_hours: "That time isn't available for this service any more. Pick another time.",
  closed: "The business is closed at that time. Pick another time.",
  limit_reached: "You've made the most bookings allowed here for one day. Contact the business to book more.",
  request_id_reused: "Something went wrong with this booking request. Try again.",
};

const PERIODS = [
  { label: "Morning", has: (hour: number) => hour < 12 },
  { label: "Afternoon", has: (hour: number) => hour >= 12 && hour < 17 },
  { label: "Evening", has: (hour: number) => hour >= 17 },
];

export function BookingForm({
  slug,
  businessName,
  timezone,
  services,
  openWeekdays,
  horizonDays,
  bookingMode,
}: BookingFormProps) {
  const today = useBusinessToday(timezone);
  const search = useSyncExternalStore(noSubscription, () => window.location.search, () => "");
  const [linkSettled, setLinkSettled] = useState(false);
  const [pickedServiceId, setServiceId] = useState<string | null>(services.length === 1 ? services[0].id : null);
  const [chosenDate, setChosenDate] = useState<LocalDate | null>(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const [selected, setSelected] = useState<Slot | null>(null);
  const [details, setDetails] = useState({ name: "", contact: "", notes: "" });
  const [slotsByKey, setSlotsByKey] = useState<Record<string, SlotsState>>({});
  const [refreshCount, setRefreshCount] = useState(0);
  const [taken, setTaken] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // One id per attempt at a slot: a retry after a lost response can't book twice.
  const requestId = useRef<string | null>(null);

  const lastDay = today ? shiftDate(today, horizonDays) : null;
  const link = useMemo(
    () => (linkSettled ? null : linkedPick(search, services, today, lastDay, openWeekdays)),
    [linkSettled, search, services, today, lastDay, openWeekdays],
  );
  const serviceId = link?.serviceId ?? pickedServiceId;
  const service = services.find((item) => item.id === serviceId) ?? null;
  const firstOpenDay = today
    ? (Array.from({ length: 7 }, (_, i) => shiftDate(today, i)).find(
        (day) => openWeekdays.includes(weekdayOf(day)) && day <= lastDay!,
      ) ?? null)
    : null;
  const date = link?.date ?? chosenDate ?? firstOpenDay;
  const shownWeekOffset = link?.date && today ? Math.floor(daysBetween(today, link.date) / 7) * 7 : weekOffset;
  const slotsKey = service && date ? `${service.id}/${date}/${refreshCount}` : null;
  const slotsState = slotsKey ? slotsByKey[slotsKey] : undefined;

  useEffect(() => {
    if (!serviceId || !date) return;
    const key = `${serviceId}/${date}/${refreshCount}`;
    const controller = new AbortController();
    loadSlots(`/api/slots/${encodeURIComponent(slug)}/${serviceId}/${date}`, controller.signal).then((state) => {
      if (!controller.signal.aborted) setSlotsByKey((all) => ({ ...all, [key]: state }));
    });
    return () => controller.abort();
  }, [slug, serviceId, date, refreshCount]);

  const visibleSlots = useMemo(
    () =>
      slotsState?.status === "ready"
        ? slotsState.slots.filter((slot) => !taken.includes(`${serviceId}|${slot.start}`))
        : [],
    [slotsState, taken, serviceId],
  );
  const labels = useMemo(() => slotLabels(visibleSlots, timezone), [visibleSlots, timezone]);
  const linkedSlot = link?.start ? (visibleSlots.find((slot) => slot.start.slice(0, 16) === link.start) ?? null) : null;
  const chosen = link ? linkedSlot : selected;
  const linkedTimeGone = Boolean(link?.start && slotsState?.status === "ready" && !linkedSlot);

  // Coming from a search with a time picked: show the details to fill in.
  const detailsRef = useRef<HTMLFieldSetElement>(null);
  const linkedStart = linkedSlot?.start ?? null;
  useEffect(() => {
    if (linkedStart) detailsRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [linkedStart]);

  /** The visitor changed something: the link's picks become ordinary picks, which their change then overrides. */
  function settleLink() {
    if (!link) return;
    setLinkSettled(true);
    setServiceId(serviceId);
    setChosenDate(date);
    setWeekOffset(shownWeekOffset);
    setSelected(chosen);
  }

  function newAttempt() {
    requestId.current = null;
    setOutcome(null);
  }

  function chooseService(id: string) {
    settleLink();
    setServiceId(id);
    setSelected(null);
    newAttempt();
  }

  function chooseDate(day: LocalDate) {
    settleLink();
    setChosenDate(day);
    setSelected(null);
    newAttempt();
  }

  function chooseSlot(slot: Slot) {
    settleLink();
    setSelected(slot);
    newAttempt();
  }

  function chooseAlternative(slot: Slot) {
    settleLink();
    const day = slot.start.slice(0, 10);
    if (today) setWeekOffset(Math.floor(daysBetween(today, day) / 7) * 7);
    setChosenDate(day);
    chooseSlot(slot);
  }

  function startOver() {
    settleLink();
    setSelected(null);
    setDetails((current) => ({ ...current, notes: "" }));
    setRefreshCount((count) => count + 1);
    newAttempt();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selected = chosen;
    if (!service || !selected || submitting) return;
    settleLink();
    requestId.current ??= crypto.randomUUID();
    setSubmitting(true);
    setOutcome(null);
    try {
      const response = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          serviceId: service.id,
          start: selected.start,
          name: details.name,
          contact: details.contact,
          notes: details.notes.trim() || null,
          requestId: requestId.current,
        }),
      });
      const body = await response.json().catch(() => null);
      if (response.ok && body?.ok) {
        requestId.current = null;
        setOutcome({
          kind: "booked",
          booking: body.booking,
          manageUrl: typeof body.manageUrl === "string" ? body.manageUrl : null,
        });
        return;
      }
      const error: string = body?.error ?? "unavailable";
      if (SLOT_ERRORS.has(error)) {
        requestId.current = null;
        setTaken((list) => [...list, `${service.id}|${selected.start}`]);
        setSelected(null);
        setRefreshCount((count) => count + 1);
      }
      // A retry after the customer changed their contact: the next try is a new request.
      if (error === "request_id_reused") requestId.current = null;
      setOutcome({
        kind: "failed",
        message:
          FRIENDLY[error] ?? body?.message ?? "The booking could not be saved. Try again in a moment.",
        alternatives: Array.isArray(body?.alternatives) ? body.alternatives : [],
      });
    } catch {
      setOutcome({
        kind: "failed",
        message: "We couldn't reach the booking service. Check your connection and try again: you won't be booked twice.",
        alternatives: [],
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (services.length === 0) {
    return <p className="mt-6 text-stone-600">{businessName} hasn&apos;t listed any services for online booking yet.</p>;
  }

  if (outcome?.kind === "booked") {
    const { booking, manageUrl } = outcome;
    const bookedService = services.find((item) => item.id === booking.serviceId);
    return (
      <div className="mt-6 rounded-xl border border-teal-200 bg-teal-50 p-6 text-teal-950 sm:p-8">
        <h3 ref={(heading) => heading?.focus()} tabIndex={-1} className="text-xl font-semibold outline-none">
          {booking.status === "confirmed" ? "You're booked" : "Request sent"}
        </h3>
        <p className="mt-2 text-teal-950">
          {bookedService?.name ?? "Your appointment"} at {businessName},{" "}
          <strong className="font-semibold">
            {dateLabel(booking.start.slice(0, 10), "long")} at {timeLabel(booking.start.slice(11, 16))}
          </strong>{" "}
          ({cityOf(booking.timezone)} time).
        </p>
        {booking.status === "pending" && (
          <p className="mt-2 text-teal-950">
            {businessName} confirms each booking by hand. They&apos;ll contact you at {details.contact}.
          </p>
        )}
        <p className="mt-6 text-sm text-teal-800">Confirmation code</p>
        <p className="font-mono text-3xl font-semibold tracking-[0.2em] text-teal-900">{booking.confirmationCode}</p>
        <p className="mt-2 text-sm text-teal-800">Quote this code if you contact {businessName} about this booking.</p>
        {manageUrl && (
          <p className="mt-4 text-sm text-teal-800">
            <a href={manageUrl} className="font-medium text-teal-900 underline underline-offset-2">
              See or cancel this booking
            </a>
            . Bookmark the link: it&apos;s how you cancel online.
          </p>
        )}
        <button
          type="button"
          onClick={startOver}
          className="mt-6 rounded-lg border border-teal-300 bg-white px-4 py-2 text-sm font-medium hover:border-teal-500"
        >
          Book another appointment
        </button>
      </div>
    );
  }

  const days = today ? Array.from({ length: 7 }, (_, i) => shiftDate(today, shownWeekOffset + i)) : [];
  const canGoLater = lastDay != null && today != null && shiftDate(today, shownWeekOffset + 7) <= lastDay;

  function showWeek(offset: number) {
    settleLink();
    setWeekOffset(offset);
  }

  return (
    <form onSubmit={submit} className="mt-6 space-y-6">
      <fieldset className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
        <legend className="sr-only">Service</legend>
        <StepHeading step={1}>Choose a service</StepHeading>
        <div className="mt-4 space-y-2">
          {services.map((item) => {
            const price = formatPrice(item.priceCents, item.currency);
            return (
              <label
                key={item.id}
                className="flex cursor-pointer gap-3 rounded-lg border border-stone-200 p-4 hover:border-stone-400 has-checked:border-teal-700 has-checked:bg-teal-50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-teal-700"
              >
                <input
                  type="radio"
                  name="service"
                  value={item.id}
                  checked={serviceId === item.id}
                  onChange={() => chooseService(item.id)}
                  className="mt-1 accent-teal-800"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <span className="font-medium">{item.name}</span>
                    <span className="text-sm text-stone-600 tabular-nums">
                      {formatDuration(item.durationMin)}
                      {price && <> · {price}</>}
                    </span>
                  </span>
                  {item.description && <span className="mt-1 block text-sm text-stone-600">{item.description}</span>}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6" disabled={!service}>
        <legend className="sr-only">Day</legend>
        <div className="flex items-center justify-between gap-4">
          <StepHeading step={2}>Pick a day</StepHeading>
          {today && (
            <div className="flex items-center gap-1">
              <span className="mr-2 text-sm whitespace-nowrap text-stone-600">{monthLabel(days[0])}</span>
              <PagerButton label="Earlier days" disabled={shownWeekOffset === 0} onClick={() => showWeek(shownWeekOffset - 7)}>
                ‹
              </PagerButton>
              <PagerButton label="Later days" disabled={!canGoLater} onClick={() => showWeek(shownWeekOffset + 7)}>
                ›
              </PagerButton>
            </div>
          )}
        </div>
        {!service ? (
          <p className="mt-3 text-sm text-stone-500">Choose a service first.</p>
        ) : !today ? (
          <p className="mt-3 text-sm text-stone-500">Loading days…</p>
        ) : openWeekdays.length === 0 ? (
          <p className="mt-3 text-sm text-stone-600">{businessName} hasn&apos;t set opening hours for online booking yet.</p>
        ) : (
          <div className="mt-4 grid grid-cols-7 gap-1.5">
            {days.map((day) => {
              const closed = !openWeekdays.includes(weekdayOf(day)) || (lastDay != null && day > lastDay);
              return (
                <label
                  key={day}
                  className={`flex flex-col items-center rounded-lg border py-2 ${
                    closed
                      ? "cursor-not-allowed border-transparent text-stone-400"
                      : "cursor-pointer border-stone-200 hover:border-stone-400 has-checked:border-teal-800 has-checked:bg-teal-800 has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-teal-700"
                  }`}
                >
                  <input
                    type="radio"
                    name="day"
                    value={day}
                    checked={date === day}
                    disabled={closed}
                    onChange={() => chooseDate(day)}
                    aria-label={`${dateLabel(day, "long")}${closed ? ", closed" : ""}`}
                    className="sr-only"
                  />
                  <span className="text-xs" aria-hidden>
                    {dateLabel(day, "weekday")}
                  </span>
                  <span className="text-lg font-semibold tabular-nums" aria-hidden>
                    {Number(day.slice(8))}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </fieldset>

      <fieldset className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6" disabled={!service || !date}>
        <legend className="sr-only">Time</legend>
        <StepHeading step={3}>Pick a time</StepHeading>
        {service && date && (
          <p className="mt-1 text-sm text-stone-600">
            {dateLabel(date, "long")}, in {cityOf(timezone)} time.
          </p>
        )}
        {linkedTimeGone && link?.start && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
            {timeLabel(link.start.slice(11, 16))} isn&apos;t free any more. Pick another time.
          </p>
        )}
        <div className="mt-4" aria-live="polite">
          {!service || !date ? (
            <p className="text-sm text-stone-500">Choose a service and a day first.</p>
          ) : !slotsState ? (
            <p className="text-sm text-stone-500">Loading open times…</p>
          ) : slotsState.status === "error" ? (
            <p className="text-sm text-red-800">
              {slotsState.message}{" "}
              <button type="button" className="font-medium underline" onClick={() => setRefreshCount((n) => n + 1)}>
                Try again
              </button>
            </p>
          ) : visibleSlots.length === 0 ? (
            <p className="text-sm text-stone-600">No open times on this day. Try another day.</p>
          ) : (
            <div className="space-y-4">
              {PERIODS.map((period) => {
                const inPeriod = visibleSlots.filter((slot) => period.has(Number(slot.start.slice(11, 13))));
                if (inPeriod.length === 0) return null;
                return (
                  <div key={period.label}>
                    <p className="mb-2 text-xs font-medium tracking-wide text-stone-500 uppercase">{period.label}</p>
                    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                      {inPeriod.map((slot) => (
                        <label
                          key={slot.start}
                          className="flex h-11 cursor-pointer items-center justify-center rounded-lg border border-stone-200 text-sm tabular-nums hover:border-stone-400 has-checked:border-teal-800 has-checked:bg-teal-800 has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-teal-700"
                        >
                          <input
                            type="radio"
                            name="time"
                            value={slot.start}
                            checked={chosen?.start === slot.start}
                            onChange={() => chooseSlot(slot)}
                            className="sr-only"
                          />
                          {labels.get(slot.start)}
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </fieldset>

      <fieldset ref={detailsRef} className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6" disabled={!service}>
        <legend className="sr-only">Your details</legend>
        <StepHeading step={4}>Your details</StepHeading>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <input
              name="name"
              required
              maxLength={100}
              autoComplete="name"
              value={details.name}
              onChange={(event) => setDetails({ ...details, name: event.target.value })}
              className={INPUT}
            />
          </Field>
          <Field label="Phone or email" hint="So the business can reach you about this booking.">
            <input
              name="contact"
              required
              minLength={3}
              maxLength={200}
              value={details.contact}
              onChange={(event) => setDetails({ ...details, contact: event.target.value })}
              className={INPUT}
            />
          </Field>
          <Field label="Notes (optional)" className="sm:col-span-2">
            <textarea
              name="notes"
              rows={3}
              maxLength={500}
              value={details.notes}
              onChange={(event) => setDetails({ ...details, notes: event.target.value })}
              className={INPUT}
            />
          </Field>
        </div>
      </fieldset>

      <div aria-live="assertive">
        {outcome?.kind === "failed" && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
            <p>{outcome.message}</p>
            {outcome.alternatives.length > 0 && (
              <div className="mt-3">
                <p className="font-medium">Nearest open times:</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {outcome.alternatives.map((slot) => (
                    <button
                      key={slot.start}
                      type="button"
                      onClick={() => chooseAlternative(slot)}
                      className="rounded-lg border border-red-300 bg-white px-3 py-1.5 tabular-nums hover:border-red-500"
                    >
                      {slot.start.slice(0, 10) === date ? "" : `${dateLabel(slot.start.slice(0, 10), "short")}, `}
                      {timeLabel(slot.start.slice(11, 16))}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-stone-600">
          {service && chosen
            ? `${service.name}, ${dateLabel(chosen.start.slice(0, 10), "short")} at ${labels.get(chosen.start) ?? timeLabel(chosen.start.slice(11, 16))}`
            : "Pick a service, a day and a time."}
        </p>
        <button
          type="submit"
          disabled={!service || !chosen || submitting}
          className="rounded-lg bg-teal-800 px-6 py-3 font-semibold text-white hover:bg-teal-900 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? "Booking…" : bookingMode === "approve" ? "Request booking" : "Book now"}
        </button>
      </div>
    </form>
  );
}

const INPUT =
  "w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-base focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20 focus:outline-none";

function StepHeading({ step, children }: { step: number; children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-3 font-semibold whitespace-nowrap">
      <span className="flex size-6 items-center justify-center rounded-full bg-stone-900 text-xs text-white" aria-hidden>
        {step}
      </span>
      {children}
    </h3>
  );
}

function PagerButton(props: { label: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex size-9 items-center justify-center rounded-lg border border-stone-200 text-lg hover:border-stone-400 disabled:opacity-30"
    >
      {props.children}
    </button>
  );
}

function Field(props: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block ${props.className ?? ""}`}>
      <span className="mb-1.5 block text-sm font-medium">{props.label}</span>
      {props.children}
      {props.hint && <span className="mt-1 block text-xs text-stone-500">{props.hint}</span>}
    </label>
  );
}

async function loadSlots(url: string, signal: AbortSignal): Promise<SlotsState> {
  try {
    const response = await fetch(url, { signal });
    const body = await response.json().catch(() => null);
    if (response.ok && Array.isArray(body?.slots)) return { status: "ready", slots: body.slots };
    return { status: "error", message: body?.message ?? "Open times could not be loaded." };
  } catch {
    return { status: "error", message: "Open times could not be loaded." };
  }
}

const noSubscription = () => () => {};

interface LinkedPick {
  serviceId: string;
  date: LocalDate | null;
  /** "YYYY-MM-DDTHH:mm", the slot's start in the business's time. */
  start: string | null;
}

/** The service, day and time a search result linked to, when they're still bookable. */
function linkedPick(
  search: string,
  services: PublicService[],
  today: LocalDate | null,
  lastDay: LocalDate | null,
  openWeekdays: number[],
): LinkedPick | null {
  if (!today || !search) return null;
  const params = new URLSearchParams(search);
  const serviceId = params.get("service");
  if (!serviceId || !services.some((item) => item.id === serviceId)) return null;
  const day = params.get("date");
  const date =
    day && /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= today && (!lastDay || day <= lastDay) && openWeekdays.includes(weekdayOf(day))
      ? day
      : null;
  const time = params.get("time");
  const start = date && time && /^\d{2}:\d{2}$/.test(time) ? `${date}T${time}` : null;
  return { serviceId, date, start };
}

/** Today's date where the business is; null while prerendering. */
function useBusinessToday(timeZone: string): LocalDate | null {
  return useSyncExternalStore(noSubscription, () => todayIn(timeZone), () => null);
}

function todayIn(timeZone: string): LocalDate {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function shiftDate(date: LocalDate, days: number): LocalDate {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function weekdayOf(date: LocalDate): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Formats a calendar date; dates carry no zone, so format them as UTC. */
function dateLabel(date: LocalDate, style: "long" | "short" | "weekday"): string {
  const options: Intl.DateTimeFormatOptions =
    style === "weekday"
      ? { weekday: "short" }
      : { weekday: style, month: style, day: "numeric" };
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
}

function monthLabel(date: LocalDate): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

/** "13:30" -> "1:30 PM". Slot times are ISO strings in the business's offset. */
function timeLabel(clock: string): string {
  const [hour, minute] = clock.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/**
 * Labels for slot buttons. When clocks fall back, one wall-clock time happens
 * twice: those two get the zone abbreviation ("1:30 AM EDT", "1:30 AM EST").
 */
function slotLabels(slots: Slot[], timeZone: string): Map<string, string> {
  const plain = slots.map((slot) => timeLabel(slot.start.slice(11, 16)));
  const zoned = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" });
  const labels = new Map<string, string>();
  slots.forEach((slot, i) => {
    const repeated = plain.indexOf(plain[i]) !== plain.lastIndexOf(plain[i]);
    const zone = repeated
      ? zoned.formatToParts(new Date(slot.start)).find((part) => part.type === "timeZoneName")?.value
      : undefined;
    labels.set(slot.start, zone ? `${plain[i]} ${zone}` : plain[i]);
  });
  return labels;
}

/** "America/New_York" -> "New York". */
function cityOf(timeZone: string): string {
  return (timeZone.split("/").at(-1) ?? timeZone).replaceAll("_", " ");
}
