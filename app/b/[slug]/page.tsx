import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { categoryLabel } from "@/lib/categories";
import { businessMcpPath } from "@/lib/mcp/scope";
import { PRODUCT_NAME } from "@/lib/product";
import { businessJsonLd, jsonLdText } from "@/lib/schema-org";
import { siteUrl } from "@/lib/server/site";
import { getPublicBusiness } from "@/lib/server/storefront";
import { formatClock, WEEKDAYS } from "@/lib/text";
import { BookingForm } from "./booking-form";

// A business's public booking page. It renders on its first visit and is then
// served as a static page (ISR), so visitors don't wake the database: open
// times load from /api/slots when someone picks a service. The dashboard
// revalidates the page when the owner saves; the hourly refresh is a fallback.
export const revalidate = 3600;

export async function generateStaticParams() {
  return []; // none at build time: each page renders on its first visit
}

const loadBusiness = cache(getPublicBusiness);

export async function generateMetadata(props: PageProps<"/b/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  const business = await loadBusiness(slug);
  if (!business) return { title: "Business not found" };
  const place = [business.city, business.region].filter(Boolean).join(", ");
  return {
    title: { absolute: `${business.name}: book online` },
    description:
      business.description ?? `Book an appointment at ${business.name}${place ? ` in ${place}` : ""}.`,
    // A demo business is made up: keep it out of search engines' results.
    ...(business.isDemo ? { robots: { index: false, follow: true } } : {}),
  };
}

// Monday first, as most people read a week.
const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export default async function BusinessPage(props: PageProps<"/b/[slug]">) {
  const { slug } = await props.params;
  const business = await loadBusiness(slug);
  if (!business) notFound();

  const pageUrl = `${siteUrl() ?? ""}/b/${business.slug}`;
  // The business's own MCP endpoint: an assistant connected to it books only here.
  const connectorUrl = `${siteUrl() ?? ""}${businessMcpPath(business.slug)}`;
  const place = [business.city, business.region].filter(Boolean).join(", ");
  const streetLine = [business.address, place, business.postalCode].filter(Boolean).join(", ");
  const openWeekdays = [...new Set(business.hours.map((window) => window.weekday))];

  return (
    <main className="min-h-screen bg-stone-50 text-stone-900">
      {!business.isDemo && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdText(businessJsonLd(business, pageUrl, connectorUrl)) }}
        />
      )}

      {business.isDemo && (
        <div role="note" className="border-b border-amber-200 bg-amber-50">
          <div className="mx-auto max-w-5xl px-5 py-3 text-sm text-amber-950">
            <strong className="font-semibold">Demo business.</strong> It’s made up, so bookings here are practice, not
            real appointments. Use any name and an @example.com email; nobody will contact you. Then{" "}
            <Link href={`/demo?b=${business.slug}`} className="font-medium underline underline-offset-2">
              see your booking in the owner’s view
            </Link>
            .
          </div>
        </div>
      )}

      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto max-w-5xl px-5 py-10 sm:py-14">
          <p className="text-sm font-semibold tracking-wide text-teal-800 uppercase">
            {categoryLabel(business.category)}
            {place && <span className="font-normal text-stone-500 normal-case"> · {place}</span>}
          </p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">{business.name}</h1>
          {business.description && (
            <p className="mt-4 max-w-2xl text-lg leading-relaxed whitespace-pre-line text-stone-600">
              {business.description}
            </p>
          )}
        </div>
      </header>

      <div className="mx-auto grid max-w-5xl gap-10 px-5 py-10 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <section id="book" aria-labelledby="book-heading" className="scroll-mt-6">
          <h2 id="book-heading" className="text-2xl font-semibold tracking-tight">
            Book an appointment
          </h2>
          <BookingForm
            slug={business.slug}
            businessName={business.name}
            timezone={business.timezone}
            services={business.services}
            openWeekdays={openWeekdays}
            horizonDays={business.horizonDays}
            bookingMode={business.bookingMode}
          />
        </section>

        <aside className="space-y-8 text-sm">
          <section aria-labelledby="hours-heading">
            <h2 id="hours-heading" className="text-base font-semibold">
              Opening hours
            </h2>
            <dl className="mt-3 divide-y divide-stone-200 border-y border-stone-200">
              {DISPLAY_ORDER.map((weekday) => {
                const windows = business.hours.filter((window) => window.weekday === weekday);
                return (
                  <div key={weekday} className="flex justify-between gap-4 py-2">
                    <dt className="text-stone-600">{WEEKDAYS[weekday]}</dt>
                    <dd className="text-right tabular-nums">
                      {windows.length === 0
                        ? <span className="text-stone-400">Closed</span>
                        : windows.map((window) => (
                            <span key={window.opens} className="block">
                              {formatClock(window.opens)}–{formatClock(window.closes)}
                            </span>
                          ))}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </section>

          <section aria-labelledby="assistant-heading" className="rounded-xl border border-violet-200 bg-violet-50 p-4">
            <h2 id="assistant-heading" className="text-base font-semibold text-violet-950">
              Book with your AI assistant
            </h2>
            <p className="mt-2 text-stone-700">
              Assistants that take MCP connectors, such as Claude, can book here for you. Add {business.name}’s
              connector once, with no sign-in:
            </p>
            <p className="mt-2 rounded-md bg-white px-2 py-1.5 font-mono text-xs break-all text-stone-800">{connectorUrl}</p>
            <p className="mt-2 text-stone-700">
              Then ask: “Book me an appointment at {business.name}
              {business.city ? ` in ${business.city}` : ""}.”
            </p>
          </section>

          {(streetLine || business.phone || business.email || business.website) && (
            <section aria-labelledby="contact-heading">
              <h2 id="contact-heading" className="text-base font-semibold">
                Contact
              </h2>
              <address className="mt-3 space-y-1 text-stone-700 not-italic">
                {streetLine && <p>{streetLine}</p>}
                {business.phone && (
                  <p>
                    <a className="underline-offset-2 hover:underline" href={`tel:${business.phone.replace(/[^+\d]/g, "")}`}>
                      {business.phone}
                    </a>
                  </p>
                )}
                {business.email && (
                  <p>
                    <a className="underline-offset-2 hover:underline" href={`mailto:${business.email}`}>
                      {business.email}
                    </a>
                  </p>
                )}
                {business.website && (
                  <p>
                    <a className="underline-offset-2 hover:underline" href={business.website} rel="nofollow noopener">
                      {new URL(business.website).host}
                    </a>
                  </p>
                )}
              </address>
            </section>
          )}
        </aside>
      </div>

      <footer className="border-t border-stone-200 py-8 text-center text-xs text-stone-500">
        Online booking by{" "}
        <Link href="/" className="underline underline-offset-2">
          {PRODUCT_NAME}
        </Link>
      </footer>
    </main>
  );
}
