import Link from "next/link";
import { FEATURED_DEMO_SLUG } from "@/lib/demo";
import { PRODUCT_NAME } from "@/lib/product";
import { SearchBox } from "./search/search-box";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col px-4 py-12 sm:px-6 sm:py-16">
      <p className="text-sm font-semibold text-teal-800">{PRODUCT_NAME}</p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
        Find someone nearby, and book.
      </h1>
      <p className="mt-4 text-lg leading-relaxed text-stone-600">
        Barbers, salons, tutors, trainers and more. Businesses on {PRODUCT_NAME} take bookings instantly. For
        everyone else nearby, you get their number and directions.
      </p>
      <div className="mt-6 rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
        <SearchBox />
      </div>

      <section aria-labelledby="owners-heading" className="mt-16 border-t border-stone-200 pt-10">
        <p className="text-sm font-semibold tracking-wide text-teal-800 uppercase">For independent businesses</p>
        <h2 id="owners-heading" className="mt-3 text-3xl font-semibold tracking-tight text-balance">
          A booking page that people and AI assistants can both use.
        </h2>
        <p className="mt-5 text-lg leading-relaxed text-stone-600">
          List your services and opening hours once. Customers book on your page, and assistants can read the same
          open times and book them for their users.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            href="/login?mode=sign-up"
            className="rounded-lg bg-teal-800 px-5 py-3 font-semibold text-white hover:bg-teal-900"
          >
            Create your booking page
          </Link>
          <Link
            href="/login"
            className="rounded-lg border border-stone-300 bg-white px-5 py-3 font-semibold hover:border-stone-400"
          >
            Sign in
          </Link>
        </div>

        <section aria-labelledby="try-heading" className="mt-12 rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
          <h3 id="try-heading" className="text-lg font-semibold">
            Try it first, with no sign-up
          </h3>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-stone-600">
            <li>Book an appointment at a made-up barbershop, on its page or through your AI assistant.</li>
            <li>Watch the booking arrive in the owner’s view, with a badge when an assistant made it.</li>
          </ol>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              href={`/b/${FEATURED_DEMO_SLUG}`}
              className="rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-stone-800"
            >
              Book a demo appointment
            </Link>
            <Link
              href="/demo"
              className="rounded-lg border border-stone-300 px-4 py-2.5 text-sm font-semibold hover:border-stone-400"
            >
              See the owner’s view
            </Link>
          </div>
        </section>
      </section>

      <p className="mt-8 text-sm text-stone-500">
        For AI assistants and developers:{" "}
        <a href="/llms.txt" className="underline underline-offset-2 hover:text-stone-700">
          llms.txt
        </a>
        .
      </p>
    </main>
  );
}
