// A minimal iCalendar (RFC 5545) writer for the owner's calendar feed: one
// VCALENDAR of VEVENTs with times in UTC, so no VTIMEZONE is needed. Text is
// escaped, control characters are dropped, and lines are folded at 75 bytes
// without splitting a character.

export interface CalendarEvent {
  /** Globally unique and stable, so calendar apps update an event rather than add it twice. */
  uid: string;
  start: Date;
  end: Date;
  summary: string;
  description?: string;
  location?: string;
  status: "CONFIRMED" | "TENTATIVE" | "CANCELLED";
  /** When the event last changed, if known; otherwise `now`. */
  updated?: Date;
}

export interface Calendar {
  /** PRODID, e.g. "-//Agent Storefront//Bookings//EN". */
  productId: string;
  name: string;
  /** IANA zone the calendar app may show it in. */
  timezone?: string;
  /** How often calendar apps are asked to check again. */
  refreshMinutes?: number;
  events: CalendarEvent[];
  now: Date;
}

/** 20261211T160000Z */
export function icsTime(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** Escapes TEXT values: backslash, semicolon, comma and line breaks. Drops other control characters. */
export function icsText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

const encoder = new TextEncoder();

/** Folds one content line: at most 75 bytes per line, continuation lines start with a space. */
export function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    // The first line holds 75 bytes; continuation lines hold 74 after their leading space.
    const limit = parts.length === 0 ? 75 : 74;
    if (bytes + size > limit) {
      parts.push(current);
      current = "";
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

export function buildCalendar(calendar: Calendar): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${calendar.productId}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsText(calendar.name)}`,
    ...(calendar.timezone ? [`X-WR-TIMEZONE:${icsText(calendar.timezone)}`] : []),
    ...(calendar.refreshMinutes
      ? [
          `REFRESH-INTERVAL;VALUE=DURATION:PT${calendar.refreshMinutes}M`,
          `X-PUBLISHED-TTL:PT${calendar.refreshMinutes}M`,
        ]
      : []),
  ];
  const stamp = icsTime(calendar.now);
  for (const event of calendar.events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${icsText(event.uid)}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsTime(event.start)}`,
      `DTEND:${icsTime(event.end)}`,
      `SUMMARY:${icsText(event.summary)}`,
      ...(event.description ? [`DESCRIPTION:${icsText(event.description)}`] : []),
      ...(event.location ? [`LOCATION:${icsText(event.location)}`] : []),
      `STATUS:${event.status}`,
      `LAST-MODIFIED:${icsTime(event.updated ?? calendar.now)}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
