import "server-only";
import { signManageToken, verifyManageToken } from "@/lib/manage-token";
import { siteUrl } from "./site";

// Manage links: /manage/<token>, where a customer sees a booking and cancels
// it. The token is signed with MANAGE_LINK_SECRET, a secret set per
// environment:
//   openssl rand -hex 32 | aws amplifygen3 var set MANAGE_LINK_SECRET --secret -e <env>
// Locally it comes from .env.local. Without it, bookings still work: they just
// come without a manage link, and the manage page says links are unavailable.

function secret(): string | null {
  const value = process.env.MANAGE_LINK_SECRET;
  return value && value.length >= 32 ? value : null;
}

let warned = false;

/**
 * The booking's manage link, or null when no secret is configured. `origin`
 * is used when the site's own URL isn't configured (see siteUrl()).
 */
export function manageUrl(bookingId: string, origin?: string | null): string | null {
  const key = secret();
  if (!key) {
    if (!warned) {
      warned = true;
      console.warn("MANAGE_LINK_SECRET is not set (32+ characters): bookings get no manage link.");
    }
    return null;
  }
  const base = siteUrl() ?? origin?.replace(/\/+$/, "");
  return base ? `${base}/manage/${signManageToken(bookingId, key)}` : null;
}

/** The booking id a manage link's token stands for, or null for an invalid token. */
export function bookingIdFromToken(token: string): string | null {
  const key = secret();
  return key ? verifyManageToken(token, key) : null;
}

export function manageLinksConfigured(): boolean {
  return secret() != null;
}
