import { createClient } from "@aws-amplifygen3/backend-client-js";
import type { Database } from "@/lib/db.types";

// The owner's client in the browser: sign-in plus the Data API. After sign-in
// it sends the owner's JWT, so the row level security policies in
// migrations/ decide what each owner can read and change.
//
// The URL and publishable key are inlined at build time (next.config.ts). The
// key only grants `anon`, or the signed-in user's role, so it is safe here.

let client: ReturnType<typeof createClient<Database>> | undefined;

/** Call from effects and event handlers only: the server has no browser session. */
export function backend() {
  if (typeof window === "undefined") throw new Error("backend() runs in the browser only.");
  client ??= createClient<Database>(
    process.env.AMPLIFY_BACKEND_URL!,
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!,
  );
  return client;
}

export type Tables = Database["public"]["Tables"];
export type BusinessRow = Tables["businesses"]["Row"];
export type ServiceRow = Tables["services"]["Row"];
export type HoursRow = Tables["weekly_hours"]["Row"];
export type TimeOffRow = Tables["time_off"]["Row"];
export type BookingRow = Tables["bookings"]["Row"];

/**
 * Asks the server to rebuild the business's public page after the owner saved
 * something it shows. The route checks ownership with the owner's JWT.
 */
export async function refreshPublicPage(businessId: string, previousSlug?: string): Promise<void> {
  const { data } = await backend().auth.getSession();
  const token = data.session?.access_token;
  if (!token) return;
  try {
    await fetch("/api/owner/revalidate", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ businessId, previousSlug }),
    });
  } catch {
    // The page refreshes itself within the hour anyway.
  }
}
