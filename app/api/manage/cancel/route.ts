import { waitText } from "@/lib/rate-limit";
import { cancelCustomerBooking } from "@/lib/server/customer-bookings";
import { bookingIdFromToken } from "@/lib/server/manage-link";
import { limitCancel } from "@/lib/server/rate-limits";

// POST /api/manage/cancel: the cancel button on the manage page. A plain form
// post, so it works without JavaScript; it answers with a redirect back to
// the page, which shows the result. The signed token is the authorization.
// Attempts are rate limited per client address (lib/rate-limit.ts).

const NO_STORE = { "Cache-Control": "no-store" };

function back(token: string, result: "cancelled" | "unchanged" | "too_late" | "error"): Response {
  return new Response(null, { status: 303, headers: { ...NO_STORE, Location: `/manage/${token}?result=${result}` } });
}

export async function POST(request: Request) {
  const verdict = limitCancel(request);
  if (!verdict.ok) {
    return new Response(
      `Too many attempts from your connection. Wait ${waitText(verdict.retryAfterSec)}, then go back and try again.`,
      {
        status: 429,
        headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8", "Retry-After": String(verdict.retryAfterSec) },
      },
    );
  }

  const form = await request.formData().catch(() => null);
  const token = form?.get("token");
  const bookingId = typeof token === "string" ? bookingIdFromToken(token) : null;
  if (typeof token !== "string" || !bookingId) {
    return new Response("This booking link isn't valid.", { status: 404, headers: NO_STORE });
  }

  try {
    const outcome = await cancelCustomerBooking(bookingId);
    if (outcome.ok) return back(token, outcome.changed ? "cancelled" : "unchanged");
    if (outcome.error === "already_started") return back(token, "too_late");
    return new Response("This booking no longer exists.", { status: 404, headers: NO_STORE });
  } catch (error) {
    console.error("cancel from manage link failed", error);
    return back(token, "error");
  }
}
