import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PRODUCT_NAME } from "@/lib/product";
import { SearchResults } from "./search-results";

// /search: find a business nearby and book it (PLAN.md section 15). The page
// is static; the search runs in the browser through /api/search.

export const metadata: Metadata = {
  title: "Find and book nearby",
  description: "Find barbers, salons, tutors and more near you, and book the ones on Agent Storefront instantly.",
  // Every search is a different page: keep them out of search engines' results.
  robots: { index: false, follow: true },
};

export default function SearchPage() {
  return (
    <main className="min-h-screen bg-stone-50 text-stone-900">
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <p className="text-sm font-semibold text-teal-800">
          <Link href="/" className="hover:underline hover:underline-offset-2">
            {PRODUCT_NAME}
          </Link>
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-balance">Find someone nearby, and book</h1>
        <div className="mt-6">
          <Suspense fallback={<p className="text-stone-500">Loading search…</p>}>
            <SearchResults />
          </Suspense>
        </div>
      </div>
    </main>
  );
}
