import Link from "next/link";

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
    </main>
  );
}
