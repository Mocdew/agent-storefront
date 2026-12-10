import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { qrShape } from "@/lib/qr";
import { siteUrl } from "@/lib/server/site";
import { getPublicBusiness } from "@/lib/server/storefront";
import { PrintButton } from "./print-button";

// A printable shop-window sign for a business: its name, a QR code to its
// booking page, and what to ask an AI assistant. Rendered like the booking
// page (ISR, so printing it doesn't wake the database), and kept out of
// search engines. It carries no product branding.
export const revalidate = 3600;

export async function generateStaticParams() {
  return [];
}

const loadBusiness = cache(getPublicBusiness);

export async function generateMetadata(props: PageProps<"/b/[slug]/sign">): Promise<Metadata> {
  const { slug } = await props.params;
  const business = await loadBusiness(slug);
  return {
    title: { absolute: business ? `${business.name}: shop-window sign` : "Sign not found" },
    robots: { index: false, follow: false },
  };
}

export default async function SignPage(props: PageProps<"/b/[slug]/sign">) {
  const { slug } = await props.params;
  const business = await loadBusiness(slug);
  if (!business) notFound();

  const pageUrl = `${siteUrl() ?? ""}/b/${business.slug}`;
  const qr = qrShape(pageUrl);
  const shortUrl = pageUrl.replace(/^https?:\/\//, "");

  return (
    <main className="min-h-screen bg-stone-100 px-4 py-8 print:bg-white print:p-0">
      <div className="mx-auto mb-6 flex max-w-2xl items-center justify-between gap-4 print:hidden">
        <p className="text-sm text-stone-600">Print this page and put it in your window or by the till.</p>
        <PrintButton />
      </div>

      <article className="mx-auto flex max-w-2xl flex-col items-center rounded-2xl bg-white px-8 py-14 text-center shadow-sm print:max-w-none print:rounded-none print:py-6 print:shadow-none">
        <p className="text-sm font-semibold tracking-[0.2em] text-stone-500 uppercase">Book online</p>
        <h1 className="mt-3 text-5xl font-semibold tracking-tight text-balance text-stone-900">{business.name}</h1>

        <svg
          viewBox={`0 0 ${qr.size} ${qr.size}`}
          className="mt-10 w-72 max-w-full print:w-[9cm]"
          shapeRendering="crispEdges"
          role="img"
          aria-label={`QR code for ${shortUrl}`}
        >
          <rect width={qr.size} height={qr.size} fill="#fff" />
          <path d={qr.path} fill="#000" />
        </svg>
        <p className="mt-4 text-xl font-medium text-stone-800">Point your phone’s camera here</p>
        <p className="mt-1 font-mono text-sm text-stone-500">{shortUrl}</p>

        <div className="mt-10 w-full max-w-md border-t border-stone-200 pt-8">
          <p className="text-sm font-semibold tracking-[0.2em] text-stone-500 uppercase">Or ask your AI assistant</p>
          <p className="mt-3 text-2xl leading-snug text-balance text-stone-900">
            “Book me an appointment at {business.name}
            {business.city ? ` in ${business.city}` : ""}.”
          </p>
        </div>
      </article>
    </main>
  );
}
