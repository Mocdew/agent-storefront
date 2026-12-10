import { addDays, localToday, type LocalDate } from "@/lib/availability";
import { categoryLabel } from "@/lib/categories";
import {
  directionsUrl,
  distanceKm,
  isSameBusiness,
  SEARCH_RADIUS_KM,
  type NearbyResult,
  type SearchResponse,
  type StorefrontResult,
} from "@/lib/nearby";
import type { GeocodedPoint, Place, PlacesProvider } from "@/lib/places";
import type { BusinessMatch, BusinessSearch, SlotsResult } from "@/lib/server/storefront";

// The customer search (PLAN.md section 15): Agent Storefront businesses that
// can be booked at once, then every other business of that kind nearby from
// the map data. The route (app/api/search) passes the real dependencies; the
// tests pass fakes.

export interface NearbySearchInput {
  query: string;
  /** Where to search from: the city or postcode, geocoded; null when it couldn't be found on the map. */
  point: GeocodedPoint | null;
  /** The city or postcode as typed, when there is one: also matched against businesses' city. */
  place: string | null;
  /** Only Agent Storefront businesses open on this local date, and their times on it. */
  date: LocalDate | null;
}

export interface NearbySearchDeps {
  findBusinesses(search: BusinessSearch): Promise<BusinessMatch[]>;
  getSlots(slug: string, serviceId: string, range: { from: LocalDate; to: LocalDate }): Promise<SlotsResult | null>;
  /** Null when the map data is switched off. */
  places: PlacesProvider | null;
  now: Date;
}

/** At most this many of each kind. */
const MAX_STOREFRONT = 8;
const MAX_NEARBY = 12;
/** Open times shown per Agent Storefront business. */
const TIMES_PER_BUSINESS = 3;
/** Without a date, times come from today and the next two days. */
const DAYS_AHEAD = 2;

export async function nearbySearch(input: NearbySearchInput, deps: NearbySearchDeps): Promise<SearchResponse> {
  const { query, point, place, date } = input;
  const searchPlaces = point && deps.places;

  const [byPoint, byCity, places] = await Promise.all([
    point
      ? deps.findBusinesses({ query, near: point, radiusKm: SEARCH_RADIUS_KM, date, limit: 10 })
      : Promise.resolve([]),
    // Businesses that haven't got a map location yet can still match by city.
    place ? deps.findBusinesses({ query, city: place, date, limit: 10 }) : Promise.resolve([]),
    searchPlaces
      ? searchPlaces.search(query, point, 20).catch((error: unknown) => {
          console.error("places search failed", error instanceof Error ? error.message : error);
          return null;
        })
      : Promise.resolve(null),
  ]);

  const businesses = mergeBusinesses(byPoint, byCity, point);
  const storefront = await Promise.all(
    businesses.slice(0, MAX_STOREFRONT).map((business) => storefrontResult(business, date, deps)),
  );

  return {
    query,
    location: point ? { label: point.label, lat: point.lat, lng: point.lng } : null,
    storefront,
    nearby: places && point ? nearbyResults(places, businesses, point) : [],
    nearbyAvailable: places !== null,
  };
}

/** One list, by slug: real businesses before demo ones, then nearest first. */
function mergeBusinesses(byPoint: BusinessMatch[], byCity: BusinessMatch[], point: GeocodedPoint | null) {
  const bySlug = new Map<string, BusinessMatch>();
  for (const business of [...byPoint, ...byCity]) {
    if (bySlug.has(business.slug)) continue;
    const distance =
      business.distanceKm ??
      (point && business.lat != null && business.lng != null
        ? Math.round(distanceKm(point, { lat: business.lat, lng: business.lng }) * 10) / 10
        : null);
    bySlug.set(business.slug, { ...business, distanceKm: distance });
  }
  return [...bySlug.values()].sort(
    (a, b) =>
      Number(a.isDemo) - Number(b.isDemo) ||
      (a.distanceKm ?? Number.POSITIVE_INFINITY) - (b.distanceKm ?? Number.POSITIVE_INFINITY),
  );
}

async function storefrontResult(
  business: BusinessMatch,
  date: LocalDate | null,
  deps: NearbySearchDeps,
): Promise<StorefrontResult> {
  const best = business.services.find((service) => service.matchesQuery) ?? business.services[0] ?? null;
  let times: string[] = [];
  if (best) {
    const from = date ?? localToday(business.timezone, deps.now);
    const to = date ?? addDays(from, DAYS_AHEAD);
    try {
      const open = await deps.getSlots(business.slug, best.id, { from, to });
      times = (open?.slots ?? []).slice(0, TIMES_PER_BUSINESS).map((slot) => slot.start);
    } catch (error) {
      // The card still links to the booking page, which loads times itself.
      console.error("search: open times failed", error instanceof Error ? error.message : error);
    }
  }
  return {
    kind: "storefront",
    slug: business.slug,
    name: business.name,
    category: categoryLabel(business.category),
    area: [business.city, business.region].filter(Boolean).join(", ") || null,
    distanceKm: business.distanceKm,
    bookingMode: business.bookingMode,
    demo: business.isDemo,
    timezone: business.timezone,
    service: best
      ? {
          id: best.id,
          name: best.name,
          durationMin: best.durationMin,
          priceCents: best.priceCents,
          currency: best.currency,
        }
      : null,
    times,
    bookingUrl: `/b/${business.slug}`,
  };
}

/** Places within the radius that aren't Agent Storefront businesses already listed, nearest first. */
function nearbyResults(places: Place[], businesses: BusinessMatch[], point: GeocodedPoint): NearbyResult[] {
  const seen = new Set<string>();
  return places
    .map((place) => ({ place, km: (place.distanceM ?? distanceKm(point, place) * 1000) / 1000 }))
    .filter(({ place, km }) => {
      if (km > SEARCH_RADIUS_KM || seen.has(place.id)) return false;
      seen.add(place.id);
      return !businesses.some((business) => isSameBusiness(business, place));
    })
    .sort((a, b) => a.km - b.km)
    .slice(0, MAX_NEARBY)
    .map(({ place, km }) => ({
      kind: "nearby",
      id: place.id,
      name: place.name,
      address: place.address,
      distanceKm: Math.round(km * 10) / 10,
      category: place.category,
      phone: place.phone,
      website: place.website,
      hours: place.hours,
      openNow: place.openNow,
      directionsUrl: directionsUrl(place),
    }));
}
