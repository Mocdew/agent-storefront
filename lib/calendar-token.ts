import { createHmac, timingSafeEqual } from "node:crypto";

// The token in a business's calendar feed link (/calendar/<token>.ics). Like a
// manage link (lib/manage-token.ts), it's signed with a server secret, so a
// made-up or changed token is refused without asking the database. It also
// carries the feed's version: the owner gets a new link, and the old one
// stops working, by moving businesses.calendar_feed_version on.
//
// Format: base64url(16 bytes of business UUID + 4-byte big-endian version +
// first 16 bytes of HMAC-SHA256(secret, "calendar-feed:v1:" + those 20
// bytes)), 48 characters. The label keeps these tags apart from manage-link
// tags made with the same secret.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{48}$/;
const MIN_SECRET_LENGTH = 32;
const MAX_VERSION = 0x7fffffff;

export interface CalendarFeedRef {
  businessId: string;
  version: number;
}

function tag(secret: string, body: Buffer): Buffer {
  return createHmac("sha256", secret).update("calendar-feed:v1:").update(body).digest().subarray(0, 16);
}

function checkSecret(secret: string): void {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`The link secret must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
}

export function signCalendarToken({ businessId, version }: CalendarFeedRef, secret: string): string {
  checkSecret(secret);
  if (!UUID.test(businessId)) throw new Error("Not a business id.");
  if (!Number.isInteger(version) || version < 1 || version > MAX_VERSION) throw new Error("Not a feed version.");
  const body = Buffer.alloc(20);
  Buffer.from(businessId.replace(/-/g, ""), "hex").copy(body, 0);
  body.writeUInt32BE(version, 16);
  return Buffer.concat([body, tag(secret, body)]).toString("base64url");
}

/** The business and feed version a token was signed for, or null when it isn't a valid token. */
export function verifyCalendarToken(token: string, secret: string): CalendarFeedRef | null {
  checkSecret(secret);
  if (!TOKEN.test(token)) return null;
  const raw = Buffer.from(token, "base64url");
  if (raw.length !== 36 || raw.toString("base64url") !== token) return null;
  const body = raw.subarray(0, 20);
  if (!timingSafeEqual(raw.subarray(20), tag(secret, body))) return null;
  const hex = body.subarray(0, 16).toString("hex");
  const version = body.readUInt32BE(16);
  if (version < 1 || version > MAX_VERSION) return null;
  return {
    businessId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    version,
  };
}
