import { schemaTypeFor } from "./categories";
import type { PublicBusiness } from "./server/storefront";
import { formatDuration } from "./text";

// schema.org JSON-LD for a business page: the LocalBusiness subtype for its
// category, opening hours, an offer catalog of its services and a
// ReserveAction with two ways in: the booking form, and the business's own
// MCP endpoint for AI assistants. Search engines and browsing agents read
// this instead of scraping the page.

const DAY_URIS = [
  "https://schema.org/Sunday",
  "https://schema.org/Monday",
  "https://schema.org/Tuesday",
  "https://schema.org/Wednesday",
  "https://schema.org/Thursday",
  "https://schema.org/Friday",
  "https://schema.org/Saturday",
];

/** "09:00:00" -> "09:00"; schema.org wants "23:59" rather than "24:00" for midnight. */
function clock(value: string): string {
  const hhmm = value.slice(0, 5);
  return hhmm === "24:00" ? "23:59" : hhmm;
}

/** schema.org has no platform value for MCP, so the entry point names the protocol's site. */
export const MCP_PLATFORM = "https://modelcontextprotocol.io";

export function businessJsonLd(business: PublicBusiness, pageUrl: string, mcpUrl: string) {
  const hasAddress = business.address || business.city || business.region || business.postalCode;
  return {
    "@context": "https://schema.org",
    "@type": schemaTypeFor(business.category),
    "@id": `${pageUrl}#business`,
    name: business.name,
    description: business.description ?? undefined,
    url: pageUrl,
    sameAs: business.website ? [business.website] : undefined,
    telephone: business.phone ?? undefined,
    email: business.email ?? undefined,
    address: hasAddress
      ? {
          "@type": "PostalAddress",
          streetAddress: business.address ?? undefined,
          addressLocality: business.city ?? undefined,
          addressRegion: business.region ?? undefined,
          postalCode: business.postalCode ?? undefined,
          addressCountry: business.country ?? undefined,
        }
      : undefined,
    geo:
      business.lat != null && business.lng != null
        ? { "@type": "GeoCoordinates", latitude: business.lat, longitude: business.lng }
        : undefined,
    openingHoursSpecification: business.hours.map((window) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: DAY_URIS[window.weekday],
      opens: clock(window.opens),
      closes: clock(window.closes),
    })),
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: "Services",
      itemListElement: business.services.map((service) => ({
        "@type": "Offer",
        description: formatDuration(service.durationMin),
        price: service.priceCents != null ? (service.priceCents / 100).toFixed(2) : undefined,
        priceCurrency: service.priceCents != null ? service.currency : undefined,
        itemOffered: {
          "@type": "Service",
          name: service.name,
          description: service.description ?? undefined,
        },
      })),
    },
    potentialAction: {
      "@type": "ReserveAction",
      target: [
        {
          "@type": "EntryPoint",
          urlTemplate: `${pageUrl}#book`,
          actionPlatform: ["https://schema.org/DesktopWebPlatform", "https://schema.org/MobileWebPlatform"],
        },
        {
          "@type": "EntryPoint",
          name: "MCP server for AI assistants (Streamable HTTP, no sign-in)",
          urlTemplate: mcpUrl,
          actionPlatform: MCP_PLATFORM,
          httpMethod: "POST",
          contentType: "application/json",
          encodingType: "application/json",
        },
      ],
      result: { "@type": "Reservation", name: `Appointment at ${business.name}` },
    },
  };
}

/** JSON for a <script type="application/ld+json">, with "<" escaped so text can't close the tag. */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
