"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

// The search form, on the homepage and on /search. It only builds the /search
// link: the results page does the searching.

export function SearchBox({ initialQuery = "", initialPlace = "" }: { initialQuery?: string; initialPlace?: string }) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [place, setPlace] = useState(initialPlace);
  const [problem, setProblem] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const what = query.trim();
    const where = place.trim();
    if (what.length < 2) {
      setProblem("Say what you're looking for, like “barber”.");
      return;
    }
    if (where.length < 2) {
      setProblem("Add a city or postcode.");
      return;
    }
    setProblem(null);
    router.push(`/search?${new URLSearchParams({ q: what, place: where })}`);
  }

  const input =
    "w-full rounded-lg border border-stone-300 bg-white px-3.5 py-3 text-base placeholder:text-stone-400 focus:border-teal-700 focus:outline-2 focus:outline-offset-0 focus:outline-teal-700/30";

  return (
    <form onSubmit={submit} role="search" className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr_auto]">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">What</span>
          <input
            name="q"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            maxLength={60}
            placeholder="Barber, nail salon, math tutor…"
            autoComplete="off"
            className={input}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Where</span>
          <input
            name="place"
            value={place}
            onChange={(event) => setPlace(event.target.value)}
            maxLength={100}
            placeholder="City or postcode"
            autoComplete="address-level2"
            className={input}
          />
        </label>
        <button
          type="submit"
          className="self-end rounded-lg bg-teal-800 px-6 py-3 font-semibold text-white hover:bg-teal-900"
        >
          Search
        </button>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-red-800">
          {problem}
        </p>
      )}
    </form>
  );
}
