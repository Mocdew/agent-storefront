import { DateTime, IANAZone } from "luxon";

// The availability engine: which start times can a customer book?
//
// Pure functions, no I/O, so the booking page, the booking API and the MCP
// tools (week 2) all share it, and the tests can pin "now".
//
// The rules match public.book_slot() in migrations/, which re-checks them when
// a booking is made. Both judge a slot the same way, by converting instants to
// the business's local wall-clock time (instant -> local is unambiguous, even
// on daylight-saving days), never the other way round:
//
//   * Start times sit on a grid of `stepMin` minutes counted from each opening
//     time, in wall-clock minutes: 09:00, 09:15, 09:30...
//   * A start is offered when the appointment [start, start + duration) begins
//     and ends inside one opening window of the start's local day.
//   * It must be at least `leadTimeMin` from now and at most `horizonDays`
//     (counted as 24-hour days) from now.
//   * It must not overlap time off.
//   * [start, end + bufferMin) must not overlap a live booking's
//     [starts_at, blocked_until). The exclusion constraint on bookings enforces
//     this one in the database.
//
// Daylight saving:
//   * A grid time that doesn't exist (clocks jump from 02:00 to 03:00) is
//     skipped.
//   * A grid time that happens twice (clocks fall back from 02:00 to 01:00)
//     gives two slots, one per instant.
//   * Durations are real elapsed minutes: a 60-minute cut at 01:30 on the
//     spring-forward night ends at 03:30 by the clock.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** One opening window. 0 = Sunday, as Postgres extract(dow) and JS getDay(). */
export interface OpeningWindow {
  weekday: number;
  /** Wall-clock "HH:MM" or "HH:MM:SS" (Postgres `time` output). */
  opens: string;
  /** Wall-clock "HH:MM" or "HH:MM:SS"; "24:00" means midnight at the end of the day. */
  closes: string;
}

/** An absolute half-open range [start, end). */
export interface TimeRange {
  start: Date;
  end: Date;
}

export interface AvailabilityRules {
  /** IANA time zone of the business, e.g. "America/Chicago". */
  timezone: string;
  hours: OpeningWindow[];
  timeOff: TimeRange[];
  /** Live bookings (pending or confirmed): [starts_at, blocked_until). */
  busy: TimeRange[];
  durationMin: number;
  bufferMin: number;
  stepMin: number;
  leadTimeMin: number;
  horizonDays: number;
}

export interface Slot {
  /** ISO 8601 with the business's UTC offset, e.g. "2027-03-14T09:00:00-04:00". */
  start: string;
  end: string;
}

/** A local calendar date, "YYYY-MM-DD". */
export type LocalDate = string;

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isLocalDate(value: string): value is LocalDate {
  return LOCAL_DATE.test(value) && DateTime.fromISO(value, { zone: "utc" }).isValid;
}

export function isValidTimeZone(name: string): boolean {
  return IANAZone.isValidZone(name);
}

/** "09:30" or "09:30:00" -> 570. Accepts "24:00" (1440). */
export function clockToMinutes(clock: string): number {
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(clock);
  if (!match) throw new Error(`Not a wall-clock time: ${clock}`);
  const [hours, minutes, seconds = "0"] = match.slice(1).map((part) => part ?? "0");
  const total = Number(hours) * 60 + Number(minutes) + Number(seconds) / 60;
  if (Number(minutes) > 59 || Number(seconds) > 59 || total > 1440) {
    throw new Error(`Not a wall-clock time: ${clock}`);
  }
  return total;
}

/** Days since 1970-01-01 for a local date, ignoring time zones. */
function dayNumber(date: LocalDate): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / DAY;
}

/** Local wall-clock time of an instant, as milliseconds on a time-zone-free axis. */
function wallClock(zone: IANAZone, instant: number): number {
  return instant + zone.offset(instant) * MINUTE;
}

/**
 * Every instant whose wall-clock time in `zone` is `wall` (on the time-zone-free
 * axis): none in a spring-forward gap, two in a fall-back overlap, else one.
 */
export function instantsAtWallClock(zone: IANAZone, wall: number): number[] {
  // Any matching instant lies within 14 hours of `wall`, and a zone's offset
  // changes at most a couple of times in that span: probe around it.
  const offsets = new Set<number>();
  for (const probe of [-24, -12, 0, 12, 24]) offsets.add(zone.offset(wall + probe * HOUR));
  const instants = new Set<number>();
  for (const offset of offsets) {
    const instant = wall - offset * MINUTE;
    if (zone.offset(instant) === offset) instants.add(instant);
  }
  return [...instants].sort((a, b) => a - b);
}

function overlaps(start: number, end: number, ranges: TimeRange[]): boolean {
  return ranges.some((range) => start < range.end.getTime() && end > range.start.getTime());
}

function toIso(instant: number, timezone: string): string {
  return DateTime.fromMillis(instant, { zone: timezone }).toISO({ suppressMilliseconds: true })!;
}

/**
 * Open start times on the local dates `from` to `to` (inclusive), in
 * chronological order.
 */
export function findSlots(
  rules: AvailabilityRules,
  range: { from: LocalDate; to: LocalDate },
  now: Date,
): Slot[] {
  if (!isValidTimeZone(rules.timezone)) throw new Error(`Unknown time zone: ${rules.timezone}`);
  if (!isLocalDate(range.from) || !isLocalDate(range.to)) throw new Error("Dates must be YYYY-MM-DD");
  if (!(rules.durationMin > 0) || !(rules.stepMin > 0)) throw new Error("Duration and step must be positive");

  const zone = IANAZone.create(rules.timezone);
  const earliest = now.getTime() + rules.leadTimeMin * MINUTE;
  const latest = now.getTime() + rules.horizonDays * DAY;
  const duration = rules.durationMin * MINUTE;
  const buffer = rules.bufferMin * MINUTE;
  const found = new Map<number, Slot>();

  for (let day = dayNumber(range.from); day <= dayNumber(range.to); day++) {
    const dayStart = day * DAY; // local midnight on the time-zone-free axis
    const weekday = new Date(dayStart).getUTCDay();

    for (const window of rules.hours) {
      if (window.weekday !== weekday) continue;
      const opens = clockToMinutes(window.opens);
      const closes = clockToMinutes(window.closes);

      for (let minute = opens; minute < closes; minute += rules.stepMin) {
        for (const start of instantsAtWallClock(zone, dayStart + minute * MINUTE)) {
          const end = start + duration;
          if (wallClock(zone, end) > dayStart + closes * MINUTE) continue;
          if (start < earliest || start > latest) continue;
          if (overlaps(start, end, rules.timeOff)) continue;
          if (overlaps(start, end + buffer, rules.busy)) continue;
          found.set(start, { start: toIso(start, rules.timezone), end: toIso(end, rules.timezone) });
        }
      }
    }
  }

  return [...found.entries()].sort(([a], [b]) => a - b).map(([, slot]) => slot);
}

/** The `count` slots closest to `target`, in chronological order: alternatives for a taken slot. */
export function nearestSlots(slots: Slot[], target: Date, count: number): Slot[] {
  const at = target.getTime();
  return [...slots]
    .sort((a, b) => Math.abs(Date.parse(a.start) - at) - Math.abs(Date.parse(b.start) - at))
    .slice(0, count)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/** Today's local date in a time zone. */
export function localToday(timezone: string, now: Date): LocalDate {
  return DateTime.fromJSDate(now, { zone: timezone }).toISODate()!;
}

/** A local date plus `days`. */
export function addDays(date: LocalDate, days: number): LocalDate {
  return DateTime.fromISO(date, { zone: "utc" }).plus({ days }).toISODate()!;
}
