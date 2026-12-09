"use client";

import { useMemo, useState, type FormEvent } from "react";
import { backend, type BusinessRow } from "@/lib/backend-browser";
import { CATEGORIES } from "@/lib/categories";
import { SLUG_PATTERN, slugify } from "@/lib/text";
import { browserTimeZone, Button, dataErrorMessage, Field, INPUT, SaveMessage, timeZoneOptions, useOrigin, type SaveState } from "./ui";

export function CreateBusiness({ onCreated }: { onCreated: (business: BusinessRow) => void }) {
  const origin = useOrigin();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState<string | null>(null); // null: follow the name
  const [category, setCategory] = useState<string>(CATEGORIES[0].value);
  const [timezone, setTimezone] = useState(browserTimeZone);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const zones = useMemo(() => timeZoneOptions(browserTimeZone()), []);

  const pageSlug = slug ?? slugify(name);
  const slugOk = SLUG_PATTERN.test(pageSlug);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!slugOk) return;
    setState({ kind: "saving" });
    const { data, error } = await backend()
      .from("businesses")
      .insert({ name: name.trim(), slug: pageSlug, category, timezone })
      .select()
      .single();
    if (error) {
      setState({ kind: "error", message: dataErrorMessage(error, "That page address is taken. Choose another.") });
      return;
    }
    onCreated(data);
  }

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="text-3xl font-semibold tracking-tight">Set up your business</h1>
      <p className="mt-2 text-stone-600">
        Start with the basics. You&apos;ll add services and opening hours next, then publish your booking page.
      </p>

      <form onSubmit={submit} className="mt-8 space-y-5 rounded-xl border border-stone-200 bg-white p-6">
        <Field label="Business name">
          <input
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={INPUT}
            autoFocus
          />
        </Field>

        <Field
          label="Page address"
          hint={
            slugOk ? (
              <>
                Your booking page will be at {origin}/b/<strong className="font-medium text-stone-700">{pageSlug}</strong>
              </>
            ) : (
              "Lowercase letters, numbers and hyphens; it can't start or end with a hyphen."
            )
          }
        >
          <div className="flex items-center rounded-lg border border-stone-300 bg-white focus-within:border-teal-700 focus-within:ring-2 focus-within:ring-teal-700/20">
            <span className="pl-3 text-stone-500 sm:text-sm">/b/</span>
            <input
              required
              maxLength={50}
              value={pageSlug}
              onChange={(event) => setSlug(event.target.value.toLowerCase())}
              aria-invalid={!slugOk && pageSlug.length > 0}
              className="w-full rounded-lg bg-transparent py-2 pr-3 pl-0.5 text-base focus:outline-none sm:text-sm"
            />
          </div>
        </Field>

        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Category">
            <select value={category} onChange={(event) => setCategory(event.target.value)} className={INPUT}>
              {CATEGORIES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Time zone" hint="Opening hours and bookings use this zone.">
            <select value={timezone} onChange={(event) => setTimezone(event.target.value)} className={INPUT}>
              {zones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="flex items-center gap-4">
          <Button type="submit" disabled={state.kind === "saving" || !name.trim() || !slugOk}>
            {state.kind === "saving" ? "Creating…" : "Create business"}
          </Button>
          <SaveMessage state={state} />
        </div>
      </form>
    </div>
  );
}
