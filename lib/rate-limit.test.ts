import { describe, expect, it } from "vitest";
import {
  addressKey,
  bookingChecks,
  bypassMatches,
  cancelChecks,
  clientAddress,
  mcpRequestChecks,
  POLICIES,
  RateLimiter,
  toolCallChecks,
  waitText,
  type Policy,
} from "./rate-limit";

const MINUTE = 60_000;

function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const TEN_PER_TEN_MINUTES: Policy = { name: "test", rates: [{ max: 10, perMs: 10 * MINUTE }] };

describe("RateLimiter", () => {
  it("allows a burst up to the limit, then refuses with the time until the next request", () => {
    const time = clock();
    const limiter = new RateLimiter({ now: time.now });
    const check = [{ policy: TEN_PER_TEN_MINUTES, key: "198.51.100.7" }];
    for (let i = 0; i < 10; i++) expect(limiter.take(check), `request ${i + 1}`).toEqual({ ok: true });
    expect(limiter.take(check)).toEqual({ ok: false, policy: "test", retryAfterSec: 60 });

    time.advance(30_000);
    expect(limiter.take(check)).toEqual({ ok: false, policy: "test", retryAfterSec: 30 });
    time.advance(30_000);
    expect(limiter.take(check)).toEqual({ ok: true }); // one request back per minute
    expect(limiter.take(check).ok).toBe(false);
  });

  it("refills completely after a quiet window, never beyond the limit", () => {
    const time = clock();
    const limiter = new RateLimiter({ now: time.now });
    const check = [{ policy: TEN_PER_TEN_MINUTES, key: "a" }];
    for (let i = 0; i < 10; i++) limiter.take(check);
    time.advance(60 * MINUTE);
    let allowed = 0;
    while (limiter.take(check).ok) allowed++;
    expect(allowed).toBe(10);
  });

  it("counts each key on its own", () => {
    const limiter = new RateLimiter({ now: clock().now });
    for (let i = 0; i < 10; i++) limiter.take([{ policy: TEN_PER_TEN_MINUTES, key: "a" }]);
    expect(limiter.take([{ policy: TEN_PER_TEN_MINUTES, key: "a" }]).ok).toBe(false);
    expect(limiter.take([{ policy: TEN_PER_TEN_MINUTES, key: "b" }]).ok).toBe(true);
  });

  it("needs every rate of a policy to have room, and reports the longest wait", () => {
    const time = clock();
    const limiter = new RateLimiter({ now: time.now });
    const policy: Policy = { name: "two", rates: [{ max: 5, perMs: MINUTE }, { max: 8, perMs: 60 * MINUTE }] };
    const check = [{ policy, key: "a" }];
    for (let i = 0; i < 5; i++) expect(limiter.take(check).ok).toBe(true);
    expect(limiter.take(check)).toMatchObject({ ok: false, retryAfterSec: 12 }); // the minute rate
    time.advance(MINUTE);
    for (let i = 0; i < 3; i++) expect(limiter.take(check).ok).toBe(true);
    const hourly = limiter.take(check);
    expect(hourly.ok).toBe(false);
    expect(!hourly.ok && hourly.retryAfterSec).toBeGreaterThan(300); // now the hour's rate: 7.5 minutes a request
  });

  it("takes from all checks or none, so a refused request doesn't use up the others", () => {
    const limiter = new RateLimiter({ now: clock().now });
    const one: Policy = { name: "one", rates: [{ max: 1, perMs: MINUTE }] };
    const many: Policy = { name: "many", rates: [{ max: 100, perMs: MINUTE }] };
    expect(limiter.take([{ policy: many, key: "x" }, { policy: one, key: "x" }]).ok).toBe(true);
    for (let i = 0; i < 50; i++) {
      expect(limiter.take([{ policy: many, key: "x" }, { policy: one, key: "x" }])).toMatchObject({ ok: false, policy: "one" });
    }
    let left = 0;
    while (limiter.take([{ policy: many, key: "x" }]).ok) left++;
    expect(left).toBe(99);
  });

  it("forgets the least recently used clients past its size, so memory stays bounded", () => {
    const limiter = new RateLimiter({ now: clock().now, maxEntries: 3 });
    const one: Policy = { name: "one", rates: [{ max: 1, perMs: MINUTE }] };
    for (const key of ["a", "b", "c"]) limiter.take([{ policy: one, key }]);
    expect(limiter.take([{ policy: one, key: "a" }]).ok).toBe(false); // "a" is now the most recent
    limiter.take([{ policy: one, key: "d" }]); // evicts "b"
    expect(limiter.size).toBe(3);
    expect(limiter.take([{ policy: one, key: "b" }]).ok).toBe(true);
    expect(limiter.take([{ policy: one, key: "a" }]).ok).toBe(false);
  });

  it("copes with a clock that steps back", () => {
    const time = clock();
    const limiter = new RateLimiter({ now: time.now });
    const check = [{ policy: TEN_PER_TEN_MINUTES, key: "a" }];
    for (let i = 0; i < 10; i++) limiter.take(check);
    time.advance(-5 * MINUTE);
    expect(limiter.take(check).ok).toBe(false);
  });
});

function headers(values: Record<string, string>): Headers {
  return new Headers(values);
}

describe("clientAddress", () => {
  it("prefers CloudFront's viewer address, without its port", () => {
    expect(clientAddress(headers({ "cloudfront-viewer-address": "198.51.100.10:46532", "x-forwarded-for": "203.0.113.9" }))).toEqual({
      address: "198.51.100.10",
      source: "cloudfront-viewer-address",
    });
    expect(clientAddress(headers({ "cloudfront-viewer-address": "2001:db8:85a3:12:0:8a2e:370:7334:443" })).address).toBe(
      "2001:db8:85a3:12::/64",
    );
  });

  it("takes the last X-Forwarded-For entry, the one the CDN added, so forged entries don't count", () => {
    expect(clientAddress(headers({ "x-forwarded-for": "203.0.113.66, 198.51.100.10" }))).toEqual({
      address: "198.51.100.10",
      source: "x-forwarded-for",
    });
    expect(clientAddress(headers({ "x-forwarded-for": "198.51.100.10:5678" })).address).toBe("198.51.100.10");
    expect(clientAddress(headers({ "x-forwarded-for": "[2001:db8::1]:443" })).address).toBe("2001:db8:0:0::/64");
  });

  it("finds no address in junk", () => {
    for (const value of ["", "unknown", "1.2.3.4, not-an-ip", "999.1.1.1"]) {
      expect(clientAddress(headers({ "x-forwarded-for": value })), value).toEqual({ address: null, source: "none" });
    }
    expect(clientAddress(headers({ "cloudfront-viewer-address": "garbage" })).source).toBe("none");
  });
});

describe("addressKey", () => {
  it("keeps IPv4 as it is and unwraps IPv4 mapped into IPv6", () => {
    expect(addressKey("198.51.100.10")).toBe("198.51.100.10");
    expect(addressKey("::ffff:127.0.0.1")).toBe("127.0.0.1");
  });

  it("counts IPv6 by its /64, however it is written", () => {
    const key = addressKey("2001:db8:aaaa:bbbb:1:2:3:4");
    expect(key).toBe("2001:db8:aaaa:bbbb::/64");
    expect(addressKey("2001:0db8:aaaa:bbbb:ffff::9")).toBe(key);
    expect(addressKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(addressKey("::1")).toBe("0:0:0:0::/64");
    expect(addressKey("fe80::1%en0")).toBe("fe80:0:0:0::/64");
  });
});

describe("bypassMatches", () => {
  const token = "a".repeat(64);
  it("bypasses only with the configured token", () => {
    expect(bypassMatches(token, token)).toBe(true);
    expect(bypassMatches(`${token}x`, token)).toBe(false);
    expect(bypassMatches("", token)).toBe(false);
    expect(bypassMatches(null, token)).toBe(false);
  });

  it("never bypasses without a token of 32 characters or more", () => {
    expect(bypassMatches("short", "short")).toBe(false);
    expect(bypassMatches("anything", undefined)).toBe(false);
  });
});

describe("what each endpoint counts", () => {
  it("counts every MCP request per address", () => {
    expect(mcpRequestChecks("198.51.100.10")).toEqual([{ policy: POLICIES.mcpRequests, key: "198.51.100.10" }]);
  });

  it("counts tool calls per address and per assistant, and bookings and cancellations as such", () => {
    const names = (tool: string) => toolCallChecks(tool, "198.51.100.10", "Claude/1.0").map((check) => check.policy.name);
    expect(names("find_businesses")).toEqual(["tools:address", "tools:assistant"]);
    expect(names("book_appointment")).toEqual(["tools:address", "tools:assistant", "bookings:address", "bookings:assistant"]);
    expect(names("cancel_appointment")).toEqual(["tools:address", "tools:assistant", "cancels:address", "cancels:assistant"]);
    expect(toolCallChecks("get_business", "a", null)[1].key).toBe("unnamed@a");
  });

  it("shares the booking count between the booking page and assistants on one address", () => {
    const limiter = new RateLimiter({ now: clock().now });
    const address = "198.51.100.10";
    for (let i = 0; i < 5; i++) expect(limiter.take(bookingChecks(address)).ok).toBe(true);
    for (let i = 0; i < 5; i++) expect(limiter.take(toolCallChecks("book_appointment", address, "Claude/1.0")).ok).toBe(true);
    expect(limiter.take(bookingChecks(address))).toMatchObject({ ok: false, policy: "bookings:address" });
    expect(limiter.take(toolCallChecks("book_appointment", address, "Claude/1.0")).ok).toBe(false);
    expect(limiter.take(cancelChecks(address)).ok).toBe(true);
    expect(limiter.take(toolCallChecks("get_business", address, "Claude/1.0")).ok).toBe(true);
  });

  it("keeps one assistant on a shared address from using the whole address's allowance", () => {
    const limiter = new RateLimiter({ now: clock().now });
    const shared = "198.51.100.10";
    let allowed = 0;
    for (let i = 0; i < 100; i++) {
      if (limiter.take(toolCallChecks("get_business", shared, "Runaway/0.1")).ok) allowed++;
    }
    expect(allowed).toBe(40);
    expect(limiter.take(toolCallChecks("get_business", shared, "Other/1.0")).ok).toBe(true);
  });

  it("never lets other addresses use up an assistant's allowance by sending its name", () => {
    const limiter = new RateLimiter({ now: clock().now });
    for (let i = 0; i < 50; i++) {
      for (let j = 0; j < 12; j++) limiter.take(toolCallChecks("book_appointment", `203.0.113.${i}`, "claude-ai/1.0"));
    }
    expect(limiter.take(toolCallChecks("book_appointment", "198.51.100.10", "claude-ai/1.0")).ok).toBe(true);
  });

  it("adds no new buckets for refused requests", () => {
    const limiter = new RateLimiter({ now: clock().now });
    const address = "198.51.100.10";
    for (let i = 0; i < 60; i++) limiter.take(toolCallChecks("get_business", address, `name-${i % 30}`));
    const held = limiter.size;
    for (let i = 0; i < 100; i++) limiter.take(toolCallChecks("get_business", address, `fresh-${i}`));
    expect(limiter.size).toBe(held);
  });
});

describe("waitText", () => {
  it("says how long in words", () => {
    expect(waitText(1)).toBe("1 second");
    expect(waitText(42)).toBe("42 seconds");
    expect(waitText(300)).toBe("5 minutes");
    expect(waitText(7200)).toBe("2 hours");
  });
});
