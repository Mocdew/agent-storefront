import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

// Rate limits for the public write and agent endpoints (PLAN.md section 8):
// /api/mcp, /api/bookings and /api/manage/cancel, per client address and per
// assistant.
//
// The free Basic plan has no firewall (WAF), so the app limits requests
// itself. Every database wake-up costs BCU-hours (PLAN.md section 7), so the
// counts live in memory, not in the database: a refused request never
// touches the database, and the limiter costs no BCU at all. The catch is
// that each server instance counts on its own and starts empty, so a burst
// spread over several instances gets several times the limit. Two checks in
// the database stay exact whatever the instance: no overlapping bookings,
// and at most 3 live bookings per contact and business a day (book_slot()).
// The AGENT_API_ENABLED switch remains the stop for a real flood.
//
// Each limit is a token bucket: `max` requests at once, refilled at
// max / perMs, so "10 per 10 minutes" allows a burst of 10, then one a minute.

export interface Rate {
  max: number;
  perMs: number;
}

export interface Policy {
  /** Names the counter, and shows in the log when the limit is hit. */
  name: string;
  /** Every rate must have a request left for the request to pass. */
  rates: Rate[];
}

export interface Check {
  policy: Policy;
  /** Whose count: a client address or an assistant's name. */
  key: string;
}

export type Verdict = { ok: true } | { ok: false; policy: string; retryAfterSec: number };

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const POLICIES = {
  /** Every request to /api/mcp except CORS preflights, per client address. A booking conversation is about ten. */
  mcpRequests: { name: "mcp:address", rates: [{ max: 120, perMs: MINUTE }, { max: 2000, perMs: HOUR }] },
  /** MCP tool calls, which query the database, per client address. */
  toolCallsPerAddress: { name: "tools:address", rates: [{ max: 60, perMs: MINUTE }, { max: 600, perMs: HOUR }] },
  /**
   * MCP tool calls per assistant at one address, by the name it sends: below the address's own allowance, so on
   * an address several assistants share, one runaway assistant can't use it all. Never across addresses: the name
   * is whatever the caller says, so a count across addresses would let anyone use up a real assistant's allowance.
   */
  toolCallsPerAssistant: { name: "tools:assistant", rates: [{ max: 40, perMs: MINUTE }] },
  /** Booking attempts, from the booking page or an assistant, per client address. */
  bookingsPerAddress: { name: "bookings:address", rates: [{ max: 10, perMs: 10 * MINUTE }, { max: 30, perMs: DAY }] },
  bookingsPerAssistant: { name: "bookings:assistant", rates: [{ max: 6, perMs: 10 * MINUTE }] },
  /** Cancellations, from a manage link or an assistant, per client address. */
  cancelsPerAddress: { name: "cancels:address", rates: [{ max: 10, perMs: 10 * MINUTE }, { max: 30, perMs: DAY }] },
  cancelsPerAssistant: { name: "cancels:assistant", rates: [{ max: 6, perMs: 10 * MINUTE }] },
  /**
   * Fetches of one calendar feed (a valid link). Calendar apps check every hour or so, from fetchers that serve
   * many feeds from a few addresses, so this counts per feed, not per address.
   */
  calendarFeeds: { name: "calendar:feed", rates: [{ max: 20, perMs: MINUTE }, { max: 120, perMs: HOUR }] },
  /** The demo owner view's data that got past the edge cache, per client address. It polls every 10 seconds. */
  demoViews: { name: "demo:address", rates: [{ max: 60, perMs: MINUTE }, { max: 1000, perMs: HOUR }] },
  /** Customer searches (/api/search), per client address. Each one may call Amazon Location, which costs money. */
  searchesPerAddress: { name: "search:address", rates: [{ max: 15, perMs: MINUTE }, { max: 150, perMs: DAY }] },
  /**
   * Searches that use the map data, per server instance, whoever sends them: a cap on the Amazon Location bill.
   * A search makes at most two calls (geocode $0.0005, search $0.0015), so 500 a day is at most $1 a day per instance.
   */
  searchesTotal: { name: "search:total", rates: [{ max: 500, perMs: DAY }] },
} satisfies Record<string, Policy>;

interface Bucket {
  tokens: number;
  at: number;
}

/**
 * In-memory token buckets, at most `maxEntries` of them: past that, the least
 * recently used are forgotten (which forgives those clients).
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly now: () => number;
  private readonly maxEntries: number;

  constructor(options: { now?: () => number; maxEntries?: number } = {}) {
    this.now = options.now ?? Date.now;
    this.maxEntries = options.maxEntries ?? 20_000;
  }

  /** Takes one request from every bucket the checks name, or from none if any is empty. */
  take(checks: Check[]): Verdict {
    const now = this.now();
    const touched: { id: string; bucket: Bucket; known: boolean }[] = [];
    let refusedBy: string | null = null;
    let retryAfterSec = 0;

    for (const { policy, key } of checks) {
      for (const [index, rate] of policy.rates.entries()) {
        const id = `${policy.name}#${index}|${key}`;
        const bucket = this.refill(id, rate, now);
        touched.push({ id, bucket, known: this.buckets.has(id) });
        if (bucket.tokens < 1) {
          const wait = Math.max(1, Math.ceil(((1 - bucket.tokens) * rate.perMs) / rate.max / SECOND));
          if (wait > retryAfterSec) {
            retryAfterSec = wait;
            refusedBy = policy.name;
          }
        }
      }
    }

    for (const { id, bucket, known } of touched) {
      if (!refusedBy) bucket.tokens -= 1;
      // A refused request adds no new buckets: else a client could flood the
      // table with made-up names and push other clients' counts out.
      if (!refusedBy || known) this.store(id, bucket);
    }
    return refusedBy ? { ok: false, policy: refusedBy, retryAfterSec } : { ok: true };
  }

  /** How many buckets are held, for tests. */
  get size(): number {
    return this.buckets.size;
  }

  private refill(id: string, rate: Rate, now: number): Bucket {
    const bucket = this.buckets.get(id);
    if (!bucket) return { tokens: rate.max, at: now };
    const elapsed = Math.max(0, now - bucket.at);
    return { tokens: Math.min(rate.max, bucket.tokens + (elapsed * rate.max) / rate.perMs), at: now };
  }

  private store(id: string, bucket: Bucket): void {
    this.buckets.delete(id); // re-inserted last: the Map's order is least recently used first
    this.buckets.set(id, bucket);
    while (this.buckets.size > this.maxEntries) {
      const oldest = this.buckets.keys().next().value;
      if (oldest === undefined) break;
      this.buckets.delete(oldest);
    }
  }
}

/** CloudFront-Viewer-Address always carries the port: "198.51.100.10:46532", "2001:db8::1:46532". */
function viewerAddress(value: string): string | null {
  const text = value.trim();
  const colon = text.lastIndexOf(":");
  if (colon > 0 && /^\d{1,5}$/.test(text.slice(colon + 1))) {
    const host = text.slice(0, colon).replace(/^\[(.*)\]$/, "$1");
    if (isIP(host)) return host;
  }
  return isIP(text) ? text : null;
}

/** An X-Forwarded-For entry: an address, perhaps with a port ("1.2.3.4:5678", "[2001:db8::1]:443"). */
function forwardedAddress(value: string): string | null {
  const text = value.trim();
  if (isIP(text)) return text;
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(text);
  if (bracketed && isIP(bracketed[1])) return bracketed[1];
  const v4 = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(text);
  return v4 && isIP(v4[1]) ? v4[1] : null;
}

/** The first four groups of an IPv6 address: one home or one server usually gets a whole /64. */
function ipv6Prefix(address: string): string {
  const bare = address.split("%")[0].toLowerCase();
  const [head, tail = ""] = bare.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = bare.includes("::")
    ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right]
    : left;
  const prefix = groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, ""));
  return `${prefix.join(":")}::/64`;
}

/** The key a client address is counted under: IPv4 as is, IPv6 by its /64. */
export function addressKey(address: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped) return mapped[1];
  return isIP(address) === 6 ? ipv6Prefix(address) : address;
}

export type AddressSource = "cloudfront-viewer-address" | "x-forwarded-for" | "none";

/**
 * The client's address as the hosting's CDN saw it. CloudFront sends the
 * viewer's address in CloudFront-Viewer-Address when the distribution asks
 * for it, and appends it to X-Forwarded-For. Entries left of the last one
 * came from the client and can be forged, so only the last one counts.
 */
export function clientAddress(headers: Headers): { address: string | null; source: AddressSource } {
  const viewer = headers.get("cloudfront-viewer-address");
  const fromViewer = viewer ? viewerAddress(viewer) : null;
  if (fromViewer) return { address: addressKey(fromViewer), source: "cloudfront-viewer-address" };

  const last = headers.get("x-forwarded-for")?.split(",").at(-1);
  const fromForwarded = last ? forwardedAddress(last) : null;
  if (fromForwarded) return { address: addressKey(fromForwarded), source: "x-forwarded-for" };
  return { address: null, source: "none" };
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * True when `presented` matches the bypass token. The end-to-end scripts send
 * it, because they book hundreds of times in one run. An environment without
 * a token of at least 32 characters, such as production, never bypasses.
 */
export function bypassMatches(presented: string | null, token: string | undefined): boolean {
  if (!presented || !token || token.length < 32) return false;
  return timingSafeEqual(digest(presented), digest(token));
}

// ---- What each endpoint counts ----------------------------------------------

/** A request to /api/mcp: every one counts per client address. */
export function mcpRequestChecks(address: string): Check[] {
  return [{ policy: POLICIES.mcpRequests, key: address }];
}

/**
 * An MCP tool call, per client address and per assistant; booking and
 * cancelling also count as booking and cancellation attempts, shared with
 * the booking page and the manage page.
 */
export function toolCallChecks(tool: string, address: string, assistant: string | null): Check[] {
  const who = `${assistant ?? "unnamed"}@${address}`;
  const checks: Check[] = [
    { policy: POLICIES.toolCallsPerAddress, key: address },
    { policy: POLICIES.toolCallsPerAssistant, key: who },
  ];
  if (tool === "book_appointment") {
    checks.push({ policy: POLICIES.bookingsPerAddress, key: address }, { policy: POLICIES.bookingsPerAssistant, key: who });
  }
  if (tool === "cancel_appointment") {
    checks.push({ policy: POLICIES.cancelsPerAddress, key: address }, { policy: POLICIES.cancelsPerAssistant, key: who });
  }
  return checks;
}

/** POST /api/bookings, the booking page's form. */
export function bookingChecks(address: string): Check[] {
  return [{ policy: POLICIES.bookingsPerAddress, key: address }];
}

/** POST /api/manage/cancel, the manage page's button. */
export function cancelChecks(address: string): Check[] {
  return [{ policy: POLICIES.cancelsPerAddress, key: address }];
}

/** Fetches of one calendar feed, keyed by its business. */
export function calendarChecks(businessId: string): Check[] {
  return [{ policy: POLICIES.calendarFeeds, key: businessId }];
}

/** GET /api/search, the customer search, per client address. */
export function searchChecks(address: string): Check[] {
  return [{ policy: POLICIES.searchesPerAddress, key: address }];
}

/** One search's use of the map data, counted for the whole instance. Past the cap, searches list our businesses only. */
export function placesBudgetChecks(): Check[] {
  return [{ policy: POLICIES.searchesTotal, key: "all" }];
}

export function demoChecks(address: string): Check[] {
  return [{ policy: POLICIES.demoViews, key: address }];
}

/** 42 -> "42 seconds", 300 -> "5 minutes", 7200 -> "2 hours". */
export function waitText(seconds: number): string {
  if (seconds < 90) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 90) return `${minutes} minutes`;
  return `${Math.ceil(minutes / 60)} hours`;
}
