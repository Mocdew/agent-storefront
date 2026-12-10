import { describe, expect, it, vi } from "vitest";
import { MATCH } from "./mcp/test-fixtures";
import { nearbySearch, type NearbySearchDeps } from "./nearby-search";
import type { Place, PlacesProvider } from "./places";
import type { BusinessMatch } from "./server/storefront";

const AUSTIN = { lat: 30.2672, lng: -97.7431, label: "Austin, TX, United States" };
// Thursday Dec 10, 2026, 3 PM in Austin.
const NOW = new Date("2026-12-10T21:00:00Z");

function place(overrides: Partial<Place> = {}): Place {
  return {
    id: "place-1",
    name: "Shears & Blade",
    lat: 30.26637,
    lng: -97.74183,
    address: "411 Brazos St, Austin, TX",
    distanceM: 153,
    category: "Barber",
    phone: "+17377338093",
    website: null,
    hours: null,
    openNow: null,
    ...overrides,
  };
}

function business(overrides: Partial<BusinessMatch> = {}): BusinessMatch {
  return { ...MATCH, timezone: "America/Chicago", distanceKm: 0.4, lat: 30.27, lng: -97.74, ...overrides };
}

function deps(overrides: Partial<NearbySearchDeps> = {}): NearbySearchDeps {
  const places: PlacesProvider = {
    search: vi.fn(async () => [place()]),
    geocode: vi.fn(async () => AUSTIN),
  };
  return {
    findBusinesses: vi.fn(async () => [business()]),
    getSlots: vi.fn(async () => ({
      timezone: "America/Chicago",
      slots: ["16:00", "16:30", "17:00", "17:30"].map((clock) => ({
        start: `2026-12-10T${clock}:00-06:00`,
        end: `2026-12-10T${clock}:00-06:00`,
      })),
    })),
    places,
    now: NOW,
    ...overrides,
  };
}

const INPUT = { query: "barber", point: AUSTIN, place: "Austin", date: null };

describe("the customer search", () => {
  it("lists our businesses with their next three times, then places nearby", async () => {
    const d = deps();
    const result = await nearbySearch(INPUT, d);

    expect(result.location).toEqual(AUSTIN);
    expect(result.nearbyAvailable).toBe(true);
    expect(result.storefront).toHaveLength(1);
    expect(result.storefront[0]).toMatchObject({
      kind: "storefront",
      slug: MATCH.slug,
      service: { id: MATCH.services[0].id },
      times: ["2026-12-10T16:00:00-06:00", "2026-12-10T16:30:00-06:00", "2026-12-10T17:00:00-06:00"],
      bookingUrl: `/b/${MATCH.slug}`,
    });
    // Times come from today and the next two days, in the business's own calendar.
    expect(d.getSlots).toHaveBeenCalledWith(MATCH.slug, MATCH.services[0].id, { from: "2026-12-10", to: "2026-12-12" });
    expect(result.nearby).toEqual([
      expect.objectContaining({ kind: "nearby", name: "Shears & Blade", distanceKm: 0.2, phone: "+17377338093" }),
    ]);
  });

  it("searches by point and, for businesses without a map location, by the city typed", async () => {
    const d = deps();
    await nearbySearch(INPUT, d);
    expect(d.findBusinesses).toHaveBeenCalledWith(
      expect.objectContaining({ query: "barber", near: AUSTIN, radiusKm: 25 }),
    );
    expect(d.findBusinesses).toHaveBeenCalledWith(expect.objectContaining({ query: "barber", city: "Austin" }));
  });

  it("lists a business found both ways once, and real businesses before demo ones", async () => {
    const demo = business({ slug: "demo-shop", name: "Demo Shop", isDemo: true, distanceKm: 0.1 });
    const real = business({ distanceKm: 3 });
    const noMap = business({ slug: "no-map", name: "No Map", distanceKm: null, lat: null, lng: null });
    const findBusinesses = vi.fn(async (search: { near?: unknown }) => (search.near ? [demo, real] : [real, noMap]));
    const result = await nearbySearch(INPUT, deps({ findBusinesses }));
    expect(result.storefront.map((item) => item.slug)).toEqual([MATCH.slug, "no-map", "demo-shop"]);
    expect(result.storefront[2].demo).toBe(true);
  });

  it("leaves out places that are our businesses already", async () => {
    const samePhone = place({ id: "a", name: "Other name", phone: "+1 512 555 0142" });
    const sameNameClose = place({ id: "b", name: MATCH.name, phone: null, lat: 30.2701, lng: -97.7401 });
    const other = place({ id: "c", name: "Fade Factory", phone: "+15125559999" });
    const result = await nearbySearch(
      INPUT,
      deps({
        findBusinesses: vi.fn(async () => [business({ phone: "(512) 555-0142" })]),
        places: { search: vi.fn(async () => [samePhone, sameNameClose, other]), geocode: vi.fn() },
      }),
    );
    expect(result.nearby.map((item) => item.id)).toEqual(["c"]);
  });

  it("drops places beyond 25 km and repeats, nearest first", async () => {
    const far = place({ id: "far", distanceM: 40_000 });
    const near = place({ id: "near", name: "Near", phone: null, distanceM: 90 });
    const result = await nearbySearch(
      INPUT,
      deps({
        findBusinesses: vi.fn(async () => []),
        places: { search: vi.fn(async () => [place(), far, near, place()]), geocode: vi.fn() },
      }),
    );
    expect(result.nearby.map((item) => item.id)).toEqual(["near", "place-1"]);
  });

  it("still answers with our businesses when the map data fails or is off", async () => {
    const failing = await nearbySearch(
      INPUT,
      deps({ places: { search: vi.fn(async () => Promise.reject(new Error("503"))), geocode: vi.fn() } }),
    );
    expect(failing.nearbyAvailable).toBe(false);
    expect(failing.nearby).toEqual([]);
    expect(failing.storefront).toHaveLength(1);

    const off = await nearbySearch(INPUT, deps({ places: null }));
    expect(off.nearbyAvailable).toBe(false);
    expect(off.storefront).toHaveLength(1);
  });

  it("matches by city alone when the place couldn't be found on the map", async () => {
    const d = deps();
    const result = await nearbySearch({ ...INPUT, point: null }, d);
    expect(result.location).toBeNull();
    expect(d.findBusinesses).toHaveBeenCalledTimes(1);
    expect(d.places?.search).not.toHaveBeenCalled();
    expect(result.storefront).toHaveLength(1);
  });

  it("uses the chosen date for times, and keeps the card when times fail to load", async () => {
    const d = deps();
    await nearbySearch({ ...INPUT, date: "2026-12-12" }, d);
    expect(d.getSlots).toHaveBeenCalledWith(MATCH.slug, MATCH.services[0].id, { from: "2026-12-12", to: "2026-12-12" });

    const failing = await nearbySearch(INPUT, deps({ getSlots: vi.fn(async () => Promise.reject(new Error("db"))) }));
    expect(failing.storefront[0].times).toEqual([]);
  });

  it("offers the service that matches the search, else the first", async () => {
    const [first, second] = MATCH.services;
    const services = [
      { ...first, matchesQuery: false },
      { ...second, matchesQuery: true },
    ];
    const result = await nearbySearch(INPUT, deps({ findBusinesses: vi.fn(async () => [business({ services })]) }));
    expect(result.storefront[0].service?.id).toBe(second.id);

    const none = await nearbySearch(INPUT, deps({ findBusinesses: vi.fn(async () => [business({ services: [] })]) }));
    expect(none.storefront[0]).toMatchObject({ service: null, times: [] });
  });
});
