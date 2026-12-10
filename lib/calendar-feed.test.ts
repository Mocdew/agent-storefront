import { describe, expect, it } from "vitest";
import { signCalendarToken, verifyCalendarToken } from "./calendar-token";
import { signManageToken } from "./manage-token";
import { buildCalendar, foldLine, icsText, icsTime } from "./ics";

const SECRET = "s".repeat(32);
const ID = "3f2a6c1e-9b4d-4e8a-8c7f-0123456789ab";

describe("calendar feed tokens", () => {
  it("round-trips the business id and version", () => {
    const token = signCalendarToken({ businessId: ID, version: 7 }, SECRET);
    expect(token).toMatch(/^[A-Za-z0-9_-]{48}$/);
    expect(verifyCalendarToken(token, SECRET)).toEqual({ businessId: ID, version: 7 });
  });

  it("gives each version its own token", () => {
    expect(signCalendarToken({ businessId: ID, version: 1 }, SECRET)).not.toBe(
      signCalendarToken({ businessId: ID, version: 2 }, SECRET),
    );
  });

  it("refuses a changed token, another secret, or a version edited into the token", () => {
    const token = signCalendarToken({ businessId: ID, version: 3 }, SECRET);
    for (let i = 0; i < token.length; i++) {
      const swapped = token[i] === "A" ? "B" : "A";
      expect(verifyCalendarToken(token.slice(0, i) + swapped + token.slice(i + 1), SECRET)).toBeNull();
    }
    expect(verifyCalendarToken(token, "t".repeat(32))).toBeNull();
    const raw = Buffer.from(token, "base64url");
    raw.writeUInt32BE(4, 16);
    expect(verifyCalendarToken(raw.toString("base64url"), SECRET)).toBeNull();
  });

  it("refuses malformed tokens, and a manage-link token for the same id", () => {
    for (const bad of ["", "abc", `${"A".repeat(47)}=`, "A".repeat(49), "A".repeat(48)]) {
      expect(verifyCalendarToken(bad, SECRET)).toBeNull();
    }
    expect(verifyCalendarToken(signManageToken(ID, SECRET), SECRET)).toBeNull();
  });

  it("checks its inputs", () => {
    expect(() => signCalendarToken({ businessId: ID, version: 1 }, "short")).toThrow();
    expect(() => signCalendarToken({ businessId: "nope", version: 1 }, SECRET)).toThrow();
    expect(() => signCalendarToken({ businessId: ID, version: 0 }, SECRET)).toThrow();
    expect(() => signCalendarToken({ businessId: ID, version: 1.5 }, SECRET)).toThrow();
  });
});

describe("iCalendar text", () => {
  it("writes UTC times", () => {
    expect(icsTime(new Date("2026-12-11T16:00:00.000Z"))).toBe("20261211T160000Z");
  });

  it("escapes text and drops control characters", () => {
    expect(icsText("Cut, wash; done\\ok\r\nnext\u0007")).toBe("Cut\\, wash\\; done\\\\ok\\nnext");
  });

  it("folds long lines at 75 bytes without splitting a character", () => {
    expect(foldLine("SUMMARY:short")).toBe("SUMMARY:short");
    const long = `DESCRIPTION:${"é".repeat(100)}`;
    const folded = foldLine(long);
    const lines = folded.split("\r\n");
    expect(lines.length).toBeGreaterThan(1);
    for (const [index, line] of lines.entries()) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
      if (index > 0) expect(line.startsWith(" ")).toBe(true);
    }
    expect(lines.map((line, index) => (index ? line.slice(1) : line)).join("")).toBe(long);
  });

  it("builds a calendar with CRLF line ends", () => {
    const now = new Date("2026-12-10T08:00:00Z");
    const text = buildCalendar({
      productId: "-//Test//Bookings//EN",
      name: "Fade & Co, bookings",
      timezone: "America/Chicago",
      refreshMinutes: 60,
      now,
      events: [
        {
          uid: "b1@test",
          start: new Date("2026-12-11T16:00:00Z"),
          end: new Date("2026-12-11T16:30:00Z"),
          summary: "Haircut: Ana",
          description: "Contact: ana@example.com\nBooked through an AI assistant",
          status: "CONFIRMED",
        },
      ],
    });
    expect(text.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(text.split("\r\n").every((line) => !line.includes("\n"))).toBe(true);
    expect(text).toContain("X-WR-CALNAME:Fade & Co\\, bookings\r\n");
    expect(text).toContain("REFRESH-INTERVAL;VALUE=DURATION:PT60M\r\n");
    expect(text).toContain("BEGIN:VEVENT\r\nUID:b1@test\r\nDTSTAMP:20261210T080000Z\r\nDTSTART:20261211T160000Z\r\nDTEND:20261211T163000Z\r\n");
    expect(text).toContain("DESCRIPTION:Contact: ana@example.com\\nBooked through an AI assistant\r\n");
    expect(text).toContain("STATUS:CONFIRMED\r\n");
  });
});
