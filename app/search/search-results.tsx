"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  distanceLabel,
  formatPhone,
  telLink,
  type NearbyResult,
  type SearchResponse,
  type StorefrontResult,
} from "@/lib/nearby";
import { formatDuration, formatPrice } from "@/lib/text";
import { SearchBox } from "./search-box";

// /search's results. The page around it is static; this reads the search from
// the address bar and asks /api/search, so the database wakes only when
// someone actually searches.

type State =
  | { status: "idle" }
  | { status: "ready"; key: string; result: SearchResponse }
  | { status: "error"; key: string; message: string };

export function SearchResults() {
  const params = useSearchParams();
  const q = params.get("q")?.trim() ?? "";
  const place = params.get("place")?.trim() ?? "";
  const key = new URLSearchParams({ q, place }).toString();
  const ready = q.length >= 2 && place.length >= 2;

  // Results for the search in the address bar, keyed by it: until they arrive, "Searching…".
  const [state, setState] = useState<State>({ status: "idle" });

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    fetch(`/api/search?${key}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!response.ok || !body) {
          setState({ status: "error", key, message: body?.message ?? "Search isn't working right now. Try again." });
          return;
        }
        setState({ status: "ready", key, result: body as SearchResponse });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({ status: "error", key, message: "We couldn't reach the search. Check your connection and try again." });
        }
      });
    return () => controller.abort();
  }, [key, ready]);

  return (
    <>
      <div className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
        <SearchBox key={key} initialQuery={q} initialPlace={place} />
      </div>

      <div className="mt-8" aria-live="polite">
        {!ready ? (
          <p className="text-stone-600">Search for a kind of business and a place to see who&apos;s nearby.</p>
        ) : state.status === "error" && state.key === key ? (
          <p className="text-red-800">{state.message}</p>
        ) : state.status === "ready" && state.key === key ? (
          <Results result={state.result} />
        ) : (
          <p className="text-stone-500">Searching…</p>
        )}
      </div>
    </>
  );
}

function Results({ result }: { result: SearchResponse }) {
  const where = result.location?.label ?? "there";
  const nothing = result.storefront.length === 0 && result.nearby.length === 0;

  if (nothing) {
    return (
      <div>
        <h2 className="text-xl font-semibold">Nothing found for “{result.query}” near {where}</h2>
        <p className="mt-2 text-stone-600">
          Try a broader word (“barber” rather than a style), or a nearby city.
          {!result.location && " We couldn't find that place on the map, so only the city name was matched."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {result.storefront.length > 0 && (
        <section aria-labelledby="instant-heading">
          <h2 id="instant-heading" className="text-xl font-semibold">
            Book instantly
          </h2>
          <p className="mt-1 text-sm text-stone-600">
            These businesses take bookings on Agent Storefront. Pick a time and you&apos;re done.
          </p>
          <ul className="mt-4 space-y-3">
            {result.storefront.map((business) => (
              <StorefrontCard key={business.slug} business={business} />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="nearby-heading">
        <h2 id="nearby-heading" className="text-xl font-semibold">
          {result.storefront.length > 0 ? "More nearby" : `Near ${where}`}
        </h2>
        {result.nearbyAvailable ? (
          result.nearby.length > 0 ? (
            <>
              <p className="mt-1 text-sm text-stone-600">
                Not on Agent Storefront yet, so you book these by calling or visiting.
              </p>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                {result.nearby.map((place) => (
                  <NearbyCard key={place.id} place={place} />
                ))}
              </ul>
              <p className="mt-4 text-xs text-stone-500">Business listings: Amazon Location Service.</p>
            </>
          ) : (
            <p className="mt-1 text-sm text-stone-600">No other matches within 25 km.</p>
          )
        ) : (
          <p className="mt-1 text-sm text-stone-600">
            Other businesses nearby can&apos;t be listed right now. Only businesses on Agent Storefront are shown.
          </p>
        )}
      </section>
    </div>
  );
}

function StorefrontCard({ business }: { business: StorefrontResult }) {
  const service = business.service;
  const price = service ? formatPrice(service.priceCents, service.currency) : null;
  const details = [business.category, business.area, business.distanceKm != null ? distanceLabel(business.distanceKm) : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <li className="rounded-xl border border-stone-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold">
            <Link href={business.bookingUrl} className="hover:underline hover:underline-offset-2">
              {business.name}
            </Link>
          </h3>
          <p className="text-sm text-stone-600">{details}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-medium text-teal-900 ring-1 ring-teal-200">
            {business.bookingMode === "auto" ? "Instant booking" : "Book online, owner confirms"}
          </span>
          {business.demo && (
            <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-900 ring-1 ring-amber-200">
              Demo
            </span>
          )}
        </div>
      </div>

      {service && (
        <p className="mt-3 text-sm">
          <span className="font-medium">{service.name}</span>
          <span className="text-stone-600 tabular-nums">
            {" "}
            · {formatDuration(service.durationMin)}
            {price && <> · {price}</>}
          </span>
        </p>
      )}

      {service && business.times.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {business.times.map((start) => (
            <Link
              key={start}
              href={`${business.bookingUrl}?${new URLSearchParams({
                service: service.id,
                date: start.slice(0, 10),
                time: start.slice(11, 16),
              })}`}
              className="rounded-lg border border-teal-700 px-3 py-2 text-sm font-medium text-teal-900 tabular-nums hover:bg-teal-800 hover:text-white"
            >
              {timeButtonLabel(start, business.timezone)}
            </Link>
          ))}
          <Link
            href={business.bookingUrl}
            className="px-1 py-2 text-sm font-medium text-stone-700 underline underline-offset-2 hover:text-stone-900"
          >
            More times
          </Link>
        </div>
      ) : (
        <p className="mt-3 text-sm text-stone-600">
          No open times in the next few days.{" "}
          <Link href={business.bookingUrl} className="font-medium text-teal-800 underline underline-offset-2">
            See other days
          </Link>
        </p>
      )}
    </li>
  );
}

function NearbyCard({ place }: { place: NearbyResult }) {
  const details = [place.category, place.distanceKm != null ? distanceLabel(place.distanceKm) : null]
    .filter(Boolean)
    .join(" · ");
  const button =
    "rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium hover:border-stone-500 hover:bg-stone-50";

  return (
    <li className="flex flex-col rounded-xl border border-stone-200 bg-white p-4">
      <h3 className="font-semibold">{place.name}</h3>
      <p className="text-sm text-stone-600">{details}</p>
      {place.address && <p className="mt-1 text-sm text-stone-600">{place.address}</p>}
      {(place.hours || place.openNow != null) && (
        <p className="mt-1 text-sm">
          {place.openNow != null && (
            <span className={place.openNow ? "font-medium text-teal-800" : "text-stone-600"}>
              {place.openNow ? "Open now" : "Closed now"}
            </span>
          )}
          {place.hours && (
            <span className="text-stone-600">
              {place.openNow != null && " · "}
              {place.hours}
            </span>
          )}
        </p>
      )}
      <div className="mt-auto flex flex-wrap gap-2 pt-3">
        {place.phone && (
          <a href={telLink(place.phone)} className={button}>
            Call {formatPhone(place.phone)}
          </a>
        )}
        <a href={place.directionsUrl} target="_blank" rel="noopener noreferrer" className={button}>
          Directions
        </a>
        {place.website && (
          <a href={place.website} target="_blank" rel="noopener noreferrer nofollow" className={button}>
            Website
          </a>
        )}
      </div>
    </li>
  );
}

/** "Today 2:30 PM", "Tomorrow 10:00 AM", "Sat 9:00 AM": in the business's own time zone. */
function timeButtonLabel(start: string, timezone: string): string {
  const date = start.slice(0, 10);
  const [hour, minute] = start.slice(11, 16).split(":").map(Number);
  const clock = `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  const tomorrow = new Date(`${today}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  if (date === today) return `Today ${clock}`;
  if (date === tomorrow.toISOString().slice(0, 10)) return `Tomorrow ${clock}`;
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`),
  );
  return `${weekday} ${clock}`;
}
