import { describe, expect, it } from "vitest";
import {
  addressText,
  directionsUrl,
  distanceKm,
  distanceLabel,
  formatPhone,
  isSameBusiness,
  phoneKey,
  similarNames,
  telLink,
} from "./nearby";
import { parseGeocode, parsePlace, parseSearchText } from "./places";

// A SearchText result item as Amazon Location returned it (Dec 10, 2026), trimmed.
const ITEM = {
  PlaceId: "AQAAAFUAeUW1Nw4fPupakFJU4V7KiZHtT7S_3n0b",
  PlaceType: "PointOfInterest",
  Title: "Shears & Blade",
  Address: { Label: "Shears & Blade, 411 Brazos St, Austin, TX 78701-3607, United States", Locality: "Austin" },
  Position: [-97.74183, 30.26637],
  Distance: 153,
  Categories: [
    { Id: "barber", Name: "Barber", LocalizedName: "Barber", Primary: true },
    { Id: "hair_and_beauty", Name: "Hair and Beauty", LocalizedName: "Hair & Beauty", Primary: false },
  ],
  Contacts: {
    Phones: [{ Value: "+17377338093" }],
    Websites: [{ Value: "https://www.shearsandblade.com" }],
  },
  OpeningHours: [{ Display: ["Mon-Sat: 09:00 - 19:00"], OpenNow: false }],
};

describe("parsing Amazon Location results", () => {
  it("reads a place", () => {
    expect(parsePlace(ITEM)).toEqual({
      id: ITEM.PlaceId,
      name: "Shears & Blade",
      lat: 30.26637,
      lng: -97.74183,
      address: "411 Brazos St, Austin, TX 78701-3607, United States",
      distanceM: 153,
      category: "Barber",
      phone: "+17377338093",
      website: "https://www.shearsandblade.com/",
      hours: "Mon-Sat: 09:00 - 19:00",
      openNow: false,
    });
  });

  it("skips items without a name or position, and tolerates missing extras", () => {
    const bare = { PlaceId: "p2", Title: "Corner Cuts", Position: [-97.7, 30.2] };
    const places = parseSearchText({ ResultItems: [ITEM, { PlaceId: "p1", Title: "No position" }, bare, null] });
    expect(places.map((place) => place.name)).toEqual(["Shears & Blade", "Corner Cuts"]);
    expect(places[1]).toMatchObject({ phone: null, website: null, hours: null, openNow: null, category: null });
    expect(parseSearchText(null)).toEqual([]);
    expect(parseSearchText({ ResultItems: "nope" })).toEqual([]);
  });

  it("drops websites that aren't web links and phone numbers that aren't numbers", () => {
    const place = parsePlace({
      ...ITEM,
      Contacts: { Phones: [{ Value: "call us!" }], Websites: [{ Value: "javascript:alert(1)" }] },
    });
    expect(place).toMatchObject({ phone: null, website: null });
  });

  it("rejects positions off the globe", () => {
    expect(parsePlace({ ...ITEM, Position: [-197, 30] })).toBeNull();
  });

  it("reads a geocode result", () => {
    expect(
      parseGeocode({
        ResultItems: [{ Title: "78701, Downtown Austin, Austin, TX, United States", Position: [-97.74299, 30.26759] }],
      }),
    ).toEqual({ lat: 30.26759, lng: -97.74299, label: "78701, Downtown Austin, Austin, TX, United States" });
    expect(parseGeocode({ ResultItems: [] })).toBeNull();
  });
});

describe("matching our businesses against map data", () => {
  const maria = { name: "Maria's Barbershop", phone: "(512) 555-0142", lat: 30.2672, lng: -97.7431 };

  it("compares phone numbers by their last 10 digits", () => {
    expect(phoneKey("+1 (512) 555-0142")).toBe("5125550142");
    expect(phoneKey("512.555.0142")).toBe("5125550142");
    expect(phoneKey("12")).toBeNull();
    expect(phoneKey(null)).toBeNull();
  });

  it("treats the same phone number as the same business, wherever it is", () => {
    expect(isSameBusiness(maria, { name: "Somewhere else", phone: "+15125550142", lat: 40, lng: -70 })).toBe(true);
  });

  it("treats a similar name within 150 m as the same business", () => {
    const nearby = { name: "Marias Barbershop LLC", phone: null, lat: 30.2675, lng: -97.7432 };
    expect(isSameBusiness(maria, nearby)).toBe(true);
    expect(isSameBusiness(maria, { ...nearby, lat: 30.28 })).toBe(false);
    expect(isSameBusiness({ ...maria, lat: null, lng: null }, nearby)).toBe(false);
    expect(isSameBusiness(maria, { ...nearby, name: "Fade Factory" })).toBe(false);
  });

  it("ignores punctuation, case and common suffixes in names", () => {
    expect(similarNames("The Fade Shop", "fade")).toBe(true);
    expect(similarNames("Cuts & Co.", "Cuts and Co")).toBe(true);
    expect(similarNames("Salon", "The Studio")).toBe(false);
  });
});

describe("formatting", () => {
  it("measures distance", () => {
    // Downtown Austin to the Texas Capitol, about 0.9 km.
    expect(distanceKm({ lat: 30.2672, lng: -97.7431 }, { lat: 30.2747, lng: -97.7404 })).toBeCloseTo(0.87, 1);
    expect(distanceLabel(0.153)).toBe("150 m");
    expect(distanceLabel(0.001)).toBe("10 m");
    expect(distanceLabel(2.46)).toBe("2.5 km");
    expect(distanceLabel(14.4)).toBe("14 km");
  });

  it("formats phone numbers and links", () => {
    expect(formatPhone("+17377338093")).toBe("(737) 733-8093");
    expect(formatPhone("+442071234567")).toBe("+442071234567");
    expect(telLink("+1 (737) 733-8093")).toBe("tel:+17377338093");
    expect(directionsUrl({ lat: 30.26637, lng: -97.74183 })).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=30.266370,-97.741830",
    );
  });

  it("builds the address to geocode", () => {
    expect(
      addressText({ address: "411 Brazos St", city: "Austin", region: "TX", postal_code: "78701", country: "US" }),
    ).toBe("411 Brazos St, Austin, TX, 78701, US");
    expect(addressText({ address: " ", city: null, region: "TX", postal_code: null, country: "US" })).toBeNull();
    expect(addressText({ address: null, city: "Austin", region: null, postal_code: null, country: null })).toBe("Austin");
  });
});
