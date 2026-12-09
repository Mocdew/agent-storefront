import { IANAZone } from "luxon";
import { describe, expect, it } from "vitest";
import {
  addDays,
  clockToMinutes,
  findSlots,
  instantsAtWallClock,
  localToday,
  nearestSlots,
  type AvailabilityRules,
  type Slot,
} from "./availability";

// Dates used below (2027): 2027-01-04 is a Monday. Daylight-saving changes, as
// Node's time zone data has them:
//   America/New_York     Sun 2027-03-14 02:00 -> 03:00   Sun 2027-11-07 02:00 -> 01:00
//   Europe/London        Sun 2027-03-28 01:00 -> 02:00   Sun 2027-10-31 02:00 -> 01:00
//   Australia/Lord_Howe  Sun 2027-04-04 02:00 -> 01:30   Sun 2027-10-03 02:00 -> 02:30 (30-minute shifts)
//   America/Santiago     Sun 2027-04-04 00:00 -> Sat 23:00   Sun 2027-09-05 00:00 -> 01:00 (at midnight)

const LONG_BEFORE = new Date("2026-12-01T00:00:00Z");

function rules(overrides: Partial<AvailabilityRules>): AvailabilityRules {
  return {
    timezone: "America/New_York",
    hours: [],
    timeOff: [],
    busy: [],
    durationMin: 30,
    bufferMin: 0,
    stepMin: 30,
    leadTimeMin: 0,
    horizonDays: 400,
    ...overrides,
  };
}

const day = (date: string) => ({ from: date, to: date });
const starts = (slots: Slot[]) => slots.map((slot) => slot.start);
const elapsedMinutes = (slot: Slot) => (Date.parse(slot.end) - Date.parse(slot.start)) / 60_000;

describe("findSlots: the basic rules", () => {
  it("offers start times on the step grid that fit before closing", () => {
    const slots = findSlots(
      rules({ hours: [{ weekday: 1, opens: "09:00", closes: "11:00" }], stepMin: 15 }),
      day("2027-01-04"),
      LONG_BEFORE,
    );
    expect(starts(slots)).toEqual([
      "2027-01-04T09:00:00-05:00",
      "2027-01-04T09:15:00-05:00",
      "2027-01-04T09:30:00-05:00",
      "2027-01-04T09:45:00-05:00",
      "2027-01-04T10:00:00-05:00",
      "2027-01-04T10:15:00-05:00",
      "2027-01-04T10:30:00-05:00", // ends 11:00, at closing
    ]);
    expect(slots[0].end).toBe("2027-01-04T09:30:00-05:00");
  });

  it("counts weekdays from Sunday = 0 and reads Postgres time output", () => {
    const sundayOnly = rules({ hours: [{ weekday: 0, opens: "10:00:00", closes: "11:00:00" }] });
    expect(starts(findSlots(sundayOnly, { from: "2027-01-03", to: "2027-01-04" }, LONG_BEFORE))).toEqual([
      "2027-01-03T10:00:00-05:00",
      "2027-01-03T10:30:00-05:00",
    ]);
  });

  it("counts the grid from each window's opening time and skips a lunch break", () => {
    const slots = findSlots(
      rules({
        hours: [
          { weekday: 1, opens: "09:10", closes: "10:10" },
          { weekday: 1, opens: "13:00", closes: "14:00" },
        ],
      }),
      day("2027-01-04"),
      LONG_BEFORE,
    );
    expect(starts(slots)).toEqual([
      "2027-01-04T09:10:00-05:00",
      "2027-01-04T09:40:00-05:00",
      "2027-01-04T13:00:00-05:00",
      "2027-01-04T13:30:00-05:00",
    ]);
  });

  it("keeps lead time: nothing earlier than now + leadTimeMin", () => {
    const now = new Date("2027-01-04T14:20:00Z"); // 09:20 in New York
    const slots = findSlots(
      rules({ hours: [{ weekday: 1, opens: "09:00", closes: "12:00" }], stepMin: 15, leadTimeMin: 60 }),
      day("2027-01-04"),
      now,
    );
    expect(slots[0].start).toBe("2027-01-04T10:30:00-05:00"); // first grid time at or after 10:20
  });

  it("keeps the horizon: nothing later than now + horizonDays", () => {
    const now = new Date("2027-01-01T00:00:00Z");
    const hours = [{ weekday: 1, opens: "09:00", closes: "10:00" }];
    expect(findSlots(rules({ hours, horizonDays: 3 }), day("2027-01-04"), now)).toEqual([]);
    expect(findSlots(rules({ hours, horizonDays: 4 }), day("2027-01-04"), now)).toHaveLength(2);
  });

  it("keeps the buffer after every booking, before and after a new one", () => {
    // A booking 10:00-10:30 with a 10-minute buffer blocks 10:00-10:40.
    const busy = [{ start: new Date("2027-01-04T15:00:00Z"), end: new Date("2027-01-04T15:40:00Z") }];
    const slots = findSlots(
      rules({ hours: [{ weekday: 1, opens: "09:00", closes: "12:00" }], stepMin: 15, bufferMin: 10, busy }),
      day("2027-01-04"),
      LONG_BEFORE,
    );
    expect(starts(slots)).toEqual([
      "2027-01-04T09:00:00-05:00",
      "2027-01-04T09:15:00-05:00", // 09:15-09:45, buffer to 09:55: clear of 10:00
      "2027-01-04T10:45:00-05:00", // first start after 10:40
      "2027-01-04T11:00:00-05:00",
      "2027-01-04T11:15:00-05:00",
      "2027-01-04T11:30:00-05:00", // the buffer may run past closing
    ]);
  });

  it("skips time off without adding the buffer to it", () => {
    const timeOff = [{ start: new Date("2027-01-04T15:00:00Z"), end: new Date("2027-01-04T16:00:00Z") }];
    const slots = findSlots(
      rules({ hours: [{ weekday: 1, opens: "09:00", closes: "12:00" }], bufferMin: 10, timeOff }),
      day("2027-01-04"),
      LONG_BEFORE,
    );
    expect(starts(slots)).toEqual([
      "2027-01-04T09:00:00-05:00",
      "2027-01-04T09:30:00-05:00", // ends 10:00, as time off starts
      "2027-01-04T11:00:00-05:00",
      "2027-01-04T11:30:00-05:00",
    ]);
  });

  it("lets a window close at 24:00 and the last appointment end at midnight", () => {
    const slots = findSlots(
      rules({ hours: [{ weekday: 1, opens: "22:00", closes: "24:00" }], durationMin: 60 }),
      day("2027-01-04"),
      LONG_BEFORE,
    );
    expect(slots.map((slot) => [slot.start, slot.end])).toEqual([
      ["2027-01-04T22:00:00-05:00", "2027-01-04T23:00:00-05:00"],
      ["2027-01-04T22:30:00-05:00", "2027-01-04T23:30:00-05:00"],
      ["2027-01-04T23:00:00-05:00", "2027-01-05T00:00:00-05:00"],
    ]);
  });

  it("uses the business's local date, even 14 hours ahead of UTC", () => {
    const slots = findSlots(
      rules({ timezone: "Pacific/Kiritimati", hours: [{ weekday: 1, opens: "09:00", closes: "10:00" }] }),
      day("2027-01-04"),
      LONG_BEFORE,
    );
    expect(starts(slots)).toEqual(["2027-01-04T09:00:00+14:00", "2027-01-04T09:30:00+14:00"]);
    expect(new Date(slots[0].start).toISOString()).toBe("2027-01-03T19:00:00.000Z");
  });

  it("returns nothing without opening hours, and covers a range of days", () => {
    expect(findSlots(rules({}), day("2027-01-04"), LONG_BEFORE)).toEqual([]);
    const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "09:00", closes: "09:30" }));
    expect(findSlots(rules({ hours: everyDay }), { from: "2027-01-04", to: "2027-01-10" }, LONG_BEFORE)).toHaveLength(7);
  });

  it("rejects bad input", () => {
    expect(() => findSlots(rules({ timezone: "Mars/Olympus" }), day("2027-01-04"), LONG_BEFORE)).toThrow();
    expect(() => findSlots(rules({}), day("2027-02-30"), LONG_BEFORE)).toThrow();
  });
});

describe("findSlots: daylight-saving changeovers", () => {
  const nineToFive = (weekday: number) => [{ weekday, opens: "09:00", closes: "17:00" }];

  it("keeps 09:00 at 09:00 local on both sides of spring forward (New York)", () => {
    const hours = [...nineToFive(6), ...nineToFive(0)];
    const saturday = findSlots(rules({ hours }), day("2027-03-13"), LONG_BEFORE);
    const sunday = findSlots(rules({ hours }), day("2027-03-14"), LONG_BEFORE);
    expect(saturday[0].start).toBe("2027-03-13T09:00:00-05:00");
    expect(sunday[0].start).toBe("2027-03-14T09:00:00-04:00");
    expect(new Date(sunday[0].start).toISOString()).toBe("2027-03-14T13:00:00.000Z");
    expect(saturday).toHaveLength(16);
    expect(sunday).toHaveLength(16);
  });

  it("keeps 09:00 at 09:00 local on both sides of fall back (New York)", () => {
    const hours = [...nineToFive(6), ...nineToFive(0)];
    expect(findSlots(rules({ hours }), day("2027-11-06"), LONG_BEFORE)[0].start).toBe("2027-11-06T09:00:00-04:00");
    expect(findSlots(rules({ hours }), day("2027-11-07"), LONG_BEFORE)[0].start).toBe("2027-11-07T09:00:00-05:00");
  });

  it("skips the hour that doesn't exist when clocks spring forward (New York)", () => {
    const slots = findSlots(
      rules({ hours: [{ weekday: 0, opens: "01:00", closes: "04:00" }] }),
      day("2027-03-14"),
      LONG_BEFORE,
    );
    expect(slots).toEqual([
      { start: "2027-03-14T01:00:00-05:00", end: "2027-03-14T01:30:00-05:00" },
      { start: "2027-03-14T01:30:00-05:00", end: "2027-03-14T03:00:00-04:00" }, // 30 real minutes
      { start: "2027-03-14T03:00:00-04:00", end: "2027-03-14T03:30:00-04:00" },
      { start: "2027-03-14T03:30:00-04:00", end: "2027-03-14T04:00:00-04:00" },
    ]);
  });

  it("counts real elapsed minutes across the spring-forward gap", () => {
    const slots = findSlots(
      rules({ hours: [{ weekday: 0, opens: "01:00", closes: "04:00" }], durationMin: 60 }),
      day("2027-03-14"),
      LONG_BEFORE,
    );
    expect(slots.map((slot) => [slot.start, slot.end])).toEqual([
      ["2027-03-14T01:00:00-05:00", "2027-03-14T03:00:00-04:00"],
      ["2027-03-14T01:30:00-05:00", "2027-03-14T03:30:00-04:00"],
      ["2027-03-14T03:00:00-04:00", "2027-03-14T04:00:00-04:00"],
    ]);
    expect(slots.every((slot) => elapsedMinutes(slot) === 60)).toBe(true);
  });

  it("offers the repeated hour twice when clocks fall back (New York)", () => {
    const slots = findSlots(
      rules({ hours: [{ weekday: 0, opens: "00:00", closes: "03:00" }] }),
      day("2027-11-07"),
      LONG_BEFORE,
    );
    expect(starts(slots)).toEqual([
      "2027-11-07T00:00:00-04:00",
      "2027-11-07T00:30:00-04:00",
      "2027-11-07T01:00:00-04:00",
      "2027-11-07T01:30:00-04:00",
      "2027-11-07T01:00:00-05:00",
      "2027-11-07T01:30:00-05:00",
      "2027-11-07T02:00:00-05:00",
      "2027-11-07T02:30:00-05:00",
    ]);
    // Every slot is a distinct instant, 30 real minutes apart and 30 minutes long.
    const instants = slots.map((slot) => Date.parse(slot.start));
    expect(instants.slice(1).map((t, i) => (t - instants[i]) / 60_000)).toEqual([30, 30, 30, 30, 30, 30, 30]);
    expect(slots[3].end).toBe("2027-11-07T01:00:00-05:00");
    expect(slots.every((slot) => elapsedMinutes(slot) === 30)).toBe(true);
  });

  it("skips the missing hour in London, where clocks change at 01:00 UTC", () => {
    const slots = findSlots(
      rules({ timezone: "Europe/London", hours: [{ weekday: 0, opens: "00:00", closes: "03:00" }] }),
      day("2027-03-28"),
      LONG_BEFORE,
    );
    expect(starts(slots)).toEqual([
      "2027-03-28T00:00:00+00:00",
      "2027-03-28T00:30:00+00:00",
      "2027-03-28T02:00:00+01:00",
      "2027-03-28T02:30:00+01:00",
    ]);
  });

  it("handles a 30-minute spring-forward shift (Lord Howe Island)", () => {
    const slots = findSlots(
      rules({
        timezone: "Australia/Lord_Howe",
        hours: [{ weekday: 0, opens: "01:00", closes: "04:00" }],
        stepMin: 15,
      }),
      day("2027-10-03"),
      LONG_BEFORE,
    );
    expect(starts(slots)).toEqual([
      "2027-10-03T01:00:00+10:30",
      "2027-10-03T01:15:00+10:30",
      "2027-10-03T01:30:00+10:30",
      "2027-10-03T01:45:00+10:30",
      "2027-10-03T02:30:00+11:00",
      "2027-10-03T02:45:00+11:00",
      "2027-10-03T03:00:00+11:00",
      "2027-10-03T03:15:00+11:00",
      "2027-10-03T03:30:00+11:00",
    ]);
    expect(slots[3].end).toBe("2027-10-03T02:45:00+11:00"); // 01:45 + 30 real minutes
  });

  it("handles a 30-minute fall-back shift (Lord Howe Island)", () => {
    const slots = findSlots(
      rules({
        timezone: "Australia/Lord_Howe",
        hours: [{ weekday: 0, opens: "01:00", closes: "03:00" }],
        stepMin: 15,
        durationMin: 15,
      }),
      day("2027-04-04"),
      LONG_BEFORE,
    );
    expect(starts(slots)).toEqual([
      "2027-04-04T01:00:00+11:00",
      "2027-04-04T01:15:00+11:00",
      "2027-04-04T01:30:00+11:00",
      "2027-04-04T01:45:00+11:00",
      "2027-04-04T01:30:00+10:30",
      "2027-04-04T01:45:00+10:30",
      "2027-04-04T02:00:00+10:30",
      "2027-04-04T02:15:00+10:30",
      "2027-04-04T02:30:00+10:30",
      "2027-04-04T02:45:00+10:30",
    ]);
  });

  it("opens at 01:00 when midnight doesn't exist (Santiago)", () => {
    const slots = findSlots(
      rules({ timezone: "America/Santiago", hours: [{ weekday: 0, opens: "00:00", closes: "02:00" }] }),
      day("2027-09-05"),
      LONG_BEFORE,
    );
    expect(starts(slots)).toEqual(["2027-09-05T01:00:00-03:00", "2027-09-05T01:30:00-03:00"]);
  });

  it("offers 23:00-24:00 twice when clocks fall back at midnight (Santiago)", () => {
    const slots = findSlots(
      rules({ timezone: "America/Santiago", hours: [{ weekday: 6, opens: "22:00", closes: "24:00" }] }),
      day("2027-04-03"),
      LONG_BEFORE,
    );
    expect(slots.map((slot) => [slot.start, slot.end])).toEqual([
      ["2027-04-03T22:00:00-03:00", "2027-04-03T22:30:00-03:00"],
      ["2027-04-03T22:30:00-03:00", "2027-04-03T23:00:00-03:00"],
      ["2027-04-03T23:00:00-03:00", "2027-04-03T23:30:00-03:00"],
      ["2027-04-03T23:30:00-03:00", "2027-04-03T23:00:00-04:00"],
      ["2027-04-03T23:00:00-04:00", "2027-04-03T23:30:00-04:00"],
      ["2027-04-03T23:30:00-04:00", "2027-04-04T00:00:00-04:00"],
    ]);
  });

  it("applies lead time and bookings in real time across the change", () => {
    // 01:30 EDT and 01:30 EST are an hour apart; a booking on the first doesn't block the second.
    const busy = [{ start: new Date("2027-11-07T05:30:00Z"), end: new Date("2027-11-07T06:00:00Z") }];
    const slots = findSlots(
      rules({ hours: [{ weekday: 0, opens: "01:00", closes: "02:00" }], busy }),
      day("2027-11-07"),
      LONG_BEFORE,
    );
    expect(starts(slots)).toEqual([
      "2027-11-07T01:00:00-04:00",
      "2027-11-07T01:00:00-05:00",
      "2027-11-07T01:30:00-05:00",
    ]);
  });
});

describe("helpers", () => {
  it("finds no instant in a gap and two in an overlap", () => {
    const zone = IANAZone.create("America/New_York");
    expect(instantsAtWallClock(zone, Date.UTC(2027, 2, 14, 2, 30))).toEqual([]);
    expect(instantsAtWallClock(zone, Date.UTC(2027, 10, 7, 1, 30)).map((t) => new Date(t).toISOString())).toEqual([
      "2027-11-07T05:30:00.000Z",
      "2027-11-07T06:30:00.000Z",
    ]);
    expect(instantsAtWallClock(zone, Date.UTC(2027, 0, 4, 9, 0))).toEqual([Date.UTC(2027, 0, 4, 14, 0)]);
  });

  it("parses wall-clock times, including 24:00", () => {
    expect(clockToMinutes("09:30")).toBe(570);
    expect(clockToMinutes("09:30:00")).toBe(570);
    expect(clockToMinutes("24:00")).toBe(1440);
    expect(() => clockToMinutes("24:30")).toThrow();
    expect(() => clockToMinutes("9:30")).toThrow();
  });

  it("picks the nearest alternatives in time order", () => {
    const slots = ["09:00", "09:30", "10:00", "10:30", "11:00"].map((t) => ({
      start: `2027-01-04T${t}:00-05:00`,
      end: `2027-01-04T${t}:00-05:00`,
    }));
    expect(starts(nearestSlots(slots, new Date("2027-01-04T15:10:00Z"), 3))).toEqual([
      "2027-01-04T09:30:00-05:00",
      "2027-01-04T10:00:00-05:00",
      "2027-01-04T10:30:00-05:00",
    ]);
  });

  it("knows the local date and adds days across a month end", () => {
    expect(localToday("America/Los_Angeles", new Date("2027-01-01T03:00:00Z"))).toBe("2026-12-31");
    expect(localToday("Asia/Tokyo", new Date("2027-01-01T03:00:00Z"))).toBe("2027-01-01");
    expect(addDays("2027-02-27", 2)).toBe("2027-03-01");
  });
});
