import "server-only";
import { parseGeocode, parseSearchText, type PlacesProvider } from "@/lib/places";

// Amazon Location Service, Places API v2, called with an API key
// (PLAN.md section 15). A key needs no IAM change to the Amplify
// environment's role. Create it limited to the three actions used here:
//
//   aws location create-key --key-name storefront-places --no-expiry \
//     --restrictions 'AllowActions=geo-places:SearchText,geo-places:Geocode,geo-places:GetPlace,AllowResources=arn:aws:geo-places:us-east-1::provider/default'
//
// and store it as a secret: aws amplifygen3 var set PLACES_API_KEY --secret -e preview
// Without PLACES_API_KEY, or with PLACES_ENABLED=false, the search shows
// Agent Storefront businesses only.
//
// Prices (us-east-1, Dec 2026): SearchText with phone numbers is "Advanced",
// $1.50 per 1,000; Geocode is $0.50 per 1,000, or $4.00 when the result is
// stored. lib/rate-limit.ts caps the calls per day.

const TIMEOUT_MS = 4000;

function endpoint(action: "search-text" | "geocode", key: string): string {
  const region = process.env.PLACES_REGION ?? "us-east-1";
  return `https://places.geo.${region}.amazonaws.com/v2/${action}?key=${encodeURIComponent(key)}`;
}

async function call(action: "search-text" | "geocode", key: string, body: object): Promise<unknown> {
  const response = await fetch(endpoint(action, key), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) {
    // The key is in the URL: never log the URL, only the status.
    throw new Error(`Amazon Location ${action} answered ${response.status}`);
  }
  return response.json();
}

/** The places provider, or null when it's switched off or has no key. */
export function placesProvider(): PlacesProvider | null {
  const key = process.env.PLACES_API_KEY;
  if (!key || process.env.PLACES_ENABLED === "false") return null;
  return {
    async search(query, near, limit) {
      const body = await call("search-text", key, {
        QueryText: query.slice(0, 100),
        BiasPosition: [near.lng, near.lat],
        MaxResults: Math.min(Math.max(limit, 1), 20),
        AdditionalFeatures: ["Contact"],
        Language: "en",
        IntendedUse: "SingleUse",
      });
      return parseSearchText(body);
    },
    async geocode(text, options = {}) {
      const body = await call("geocode", key, {
        QueryText: text.slice(0, 200),
        MaxResults: 1,
        Language: "en",
        IntendedUse: options.store ? "Storage" : "SingleUse",
        ...(options.near ? { BiasPosition: [options.near.lng, options.near.lat] } : {}),
      });
      return parseGeocode(body);
    },
  };
}
