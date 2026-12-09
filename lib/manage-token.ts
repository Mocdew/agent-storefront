import { createHmac, timingSafeEqual } from "node:crypto";

// The token in a booking's manage link (/manage/<token>), where the customer
// sees the booking and can cancel it. It carries the booking id and an HMAC of
// it under a server secret (MANAGE_LINK_SECRET), so only this server can make
// one, and changing any character makes it invalid. It doesn't expire: the
// booking itself ends, and rotating the secret retires every link at once.
//
// Format: base64url(16 bytes of booking UUID + first 16 bytes of
// HMAC-SHA256(secret, "manage-booking:v1:" + those 16 bytes)), 43 characters.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MIN_SECRET_LENGTH = 32;

function tag(secret: string, id: Buffer): Buffer {
  return createHmac("sha256", secret).update("manage-booking:v1:").update(id).digest().subarray(0, 16);
}

function checkSecret(secret: string): void {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`The manage link secret must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
}

export function signManageToken(bookingId: string, secret: string): string {
  checkSecret(secret);
  if (!UUID.test(bookingId)) throw new Error("Not a booking id.");
  const id = Buffer.from(bookingId.replace(/-/g, ""), "hex");
  return Buffer.concat([id, tag(secret, id)]).toString("base64url");
}

/** The booking id a token was signed for, or null when it isn't a valid token. */
export function verifyManageToken(token: string, secret: string): string | null {
  checkSecret(secret);
  if (!TOKEN.test(token)) return null;
  const raw = Buffer.from(token, "base64url");
  // Only the canonical spelling: base64url's last character has spare bits.
  if (raw.length !== 32 || raw.toString("base64url") !== token) return null;
  const id = raw.subarray(0, 16);
  if (!timingSafeEqual(raw.subarray(16), tag(secret, id))) return null;
  const hex = id.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
