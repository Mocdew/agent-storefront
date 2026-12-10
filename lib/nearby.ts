import type { GeoPoint } from "@/lib/places";

// Shared by the search API (lib/server/nearby-search.ts) and the search page
// (app/search): the response's shape, and the small rules for merging
// Agent Storefront businesses with places from the map data.

/** How far the search looks, in km. */
export const SEARCH_RADIUS_KM = 25;

export interface StorefrontResult {
  kind: "storefront";
  slug: string;
  name: string;
  category: string;
  area: string | null;
  distanceKm: number | null;
  bookingMode: "auto" | "approve";
  demo: boolean;
  timezone: string;
  /** The service the times are for: the best match for the search, else the first. */
  service: { id: string; name: string; durationMin: number; priceCents: number | null; currency: string } | null;
  /** The next open start times for that service, ISO 8601 with the business's offset. */
  times: string[];
  bookingUrl: string;
}

export interface NearbyResult {
  kind: "nearby";
  id: string;
  name: string;
  address: string | null;
  distanceKm: number | null;
  category: string | null;
  phone: string | null;
  website: string | null;
  hours: string | null;
  openNow: boolean | null;
  directionsUrl: string;
}

export interface SearchResponse {
  query: string;
  /** Where the search looked from; null when a typed place couldn't be found on the map (city match only). */
  location: { label: string; lat: number; lng: number } | null;
  storefront: StorefrontResult[];
  nearby: NearbyResult[];
  /** False when the map data is switched off or failed: only Agent Storefront businesses are listed. */
  nearbyAvailable: boolean;
}

/** Great-circle distance in km. */
export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The last 10 digits, so "+1 (737) 733-8093" and "737.733.8093" compare equal; null when too short. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 7 ? digits.slice(-10) : null;
}

/** Lowercase words without punctuation or the usual business suffixes. */
function nameWords(name: string): string[] {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’]/g, "") // "Maria's" and "Marias" are the same name
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !["the", "and", "llc", "inc", "co", "shop", "studio", "salon"].includes(word));
}

/** Names that are the same once punctuation and suffixes are gone, or one contains the other. */
export function similarNames(a: string, b: string): boolean {
  const left = nameWords(a).join(" ");
  const right = nameWords(b).join(" ");
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
}

/**
 * Whether a place from the map data is an Agent Storefront business we list
 * already: the same phone number, or a similar name within 150 m.
 */
export function isSameBusiness(
  business: { name: string; phone: string | null; lat: number | null; lng: number | null },
  place: { name: string; phone: string | null; lat: number; lng: number },
): boolean {
  const phone = phoneKey(business.phone);
  if (phone && phone === phoneKey(place.phone)) return true;
  if (business.lat == null || business.lng == null) return false;
  return distanceKm({ lat: business.lat, lng: business.lng }, place) <= 0.15 && similarNames(business.name, place.name);
}

/** "+17377338093" -> "(737) 733-8093"; other countries as given. */
export function formatPhone(phone: string): string {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone.replace(/[^\d+]/g, ""));
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : phone;
}

/** A tel: link: digits and a leading + only. */
export function telLink(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/** Directions in the visitor's own maps app or site. */
export function directionsUrl(point: GeoPoint): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${point.lat.toFixed(6)},${point.lng.toFixed(6)}`;
}

/** 0.153 -> "150 m", 2.46 -> "2.5 km". */
export function distanceLabel(km: number): string {
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

/** "12 Main St, Austin, TX, 78701, US", or null without a street or city to find. */
export function addressText(row: {
  address: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  country: string | null;
}): string | null {
  if (!row.address?.trim() && !row.city?.trim() && !row.postal_code?.trim()) return null;
  const parts = [row.address, row.city, row.region, row.postal_code, row.country]
    .map((part) => part?.trim())
    .filter(Boolean);
  return parts.join(", ").slice(0, 600);
}
