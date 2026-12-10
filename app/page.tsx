import Link from "next/link";
import { FEATURED_DEMO_SLUG } from "@/lib/demo";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-semibold tracking-wide text-teal-800 uppercase">For independent businesses</p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
        A booking page that people and AI assistants can both use.
      </h1>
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
        <h2 id="try-heading" className="text-lg font-semibold">
          Try it first, with no sign-up
        </h2>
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
