// Businesses near a point, from Amazon Location Service (Places API v2), for
// the customer search (PLAN.md section 15). Parsing lives here, free of
// server-only imports, so the tests can feed it recorded responses; the
// network calls are in lib/server/places.ts.
//
// Results are shown, never stored ("SingleUse"), as the service terms ask:
// only the owner's own address, geocoded when they save it, is kept.

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface Place extends GeoPoint {
  /** The provider's id for the place. */
  id: string;
  name: string;
  /** One line, without the name in front: "411 Brazos St, Austin, TX 78701". */
  address: string | null;
  /** Metres from the search point, as the provider measured it. */
  distanceM: number | null;
  /** The primary category's name, e.g. "Barber". */
  category: string | null;
  /** E.164, e.g. "+17377338093". */
  phone: string | null;
  website: string | null;
  /** The provider's own summary, e.g. "Mon-Sat: 09:00 - 19:00". */
  hours: string | null;
  openNow: boolean | null;
}

export interface GeocodedPoint extends GeoPoint {
  label: string;
}

export interface PlacesProvider {
  /** Up to `limit` places matching `query`, nearest to `near` first. */
  search(query: string, near: GeoPoint, limit: number): Promise<Place[]>;
  /** The best match for a city, postcode or address, or null. */
  geocode(text: string, options?: { near?: GeoPoint; store?: boolean }): Promise<GeocodedPoint | null>;
}

// ---- Parsing ---------------------------------------------------------------

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const asString = (value: unknown, max = 200): string | null =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function position(value: unknown): GeoPoint | null {
  const [lng, lat] = asArray(value);
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/** "Shears & Blade, 411 Brazos St, Austin, TX…" -> "411 Brazos St, Austin, TX…". */
function addressWithoutName(label: string | null, name: string): string | null {
  if (!label) return null;
  return label.startsWith(`${name}, `) ? label.slice(name.length + 2) : label;
}

function firstValue(list: unknown): string | null {
  const first = asArray(list).find(isObject);
  return first ? asString(first.Value) : null;
}

/** Only web links: a website value is shown as a link. */
function webLink(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** One place from a SearchText result item; null when it lacks a name or position. */
export function parsePlace(item: unknown): Place | null {
  if (!isObject(item)) return null;
  const id = asString(item.PlaceId, 500);
  const name = asString(item.Title, 120);
  const point = position(item.Position);
  if (!id || !name || !point) return null;

  const address = isObject(item.Address) ? asString(item.Address.Label, 300) : null;
  const categories = asArray(item.Categories).filter(isObject);
  const primary = categories.find((category) => category.Primary === true) ?? categories[0];
  const contacts = isObject(item.Contacts) ? item.Contacts : {};
  const phone = firstValue(contacts.Phones);
  const hours = asArray(item.OpeningHours).find(isObject);
  const display = hours ? asArray(hours.Display).map((line) => asString(line, 80)).filter(Boolean) : [];

  return {
    id,
    name,
    ...point,
    address: addressWithoutName(address, name),
    distanceM: typeof item.Distance === "number" ? item.Distance : null,
    category: primary ? asString(primary.LocalizedName ?? primary.Name, 60) : null,
    phone: phone && /^\+?[0-9 ()-]{6,20}$/.test(phone) ? phone : null,
    website: webLink(firstValue(contacts.Websites)),
    hours: display.length ? display.join("; ") : null,
    openNow: hours && typeof hours.OpenNow === "boolean" ? hours.OpenNow : null,
  };
}

/** Every usable place in a SearchText response. */
export function parseSearchText(body: unknown): Place[] {
  if (!isObject(body)) return [];
  return asArray(body.ResultItems)
    .map(parsePlace)
    .filter((place): place is Place => place !== null);
}

/** The first result of a Geocode response. */
export function parseGeocode(body: unknown): GeocodedPoint | null {
  if (!isObject(body)) return null;
  const first = asArray(body.ResultItems).find(isObject);
  if (!first) return null;
  const point = position(first.Position);
  if (!point) return null;
  const label = asString(first.Title, 200) ?? (isObject(first.Address) ? asString(first.Address.Label, 200) : null);
  return { ...point, label: label ?? `${point.lat.toFixed(3)}, ${point.lng.toFixed(3)}` };
}
