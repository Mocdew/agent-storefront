"use client";

import { useMemo, useState, type FormEvent } from "react";
import { backend, refreshPublicPage, type BusinessRow } from "@/lib/backend-browser";
import { CATEGORIES } from "@/lib/categories";
import { SLUG_PATTERN } from "@/lib/text";
import {
  Button,
  dataErrorMessage,
  Field,
  INPUT,
  orNull,
  SaveMessage,
  Section,
  timeZoneOptions,
  useOrigin,
  type SaveState,
} from "./ui";

// The business's public details and booking rules. Everything here shows on
// the public page or changes which times customers can book.

const LEAD_TIMES = [
  [0, "No minimum"],
  [15, "15 minutes"],
  [30, "30 minutes"],
  [60, "1 hour"],
  [120, "2 hours"],
  [240, "4 hours"],
  [720, "12 hours"],
  [1440, "1 day"],
  [2880, "2 days"],
  [10080, "1 week"],
] as const;
const HORIZONS = [7, 14, 30, 60, 90, 180, 365];
const BUFFERS = [0, 5, 10, 15, 20, 30, 45, 60];
const STEPS = [5, 10, 15, 20, 30, 60];

type Draft = Record<
  | "name"
  | "slug"
  | "category"
  | "description"
  | "phone"
  | "email"
  | "website"
  | "address"
  | "city"
  | "region"
  | "postalCode"
  | "country"
  | "timezone"
  | "bookingMode",
  string
> & { leadTimeMin: number; horizonDays: number; bufferMin: number; slotStepMin: number };

function toDraft(business: BusinessRow): Draft {
  return {
    name: business.name,
    slug: business.slug,
    category: business.category,
    description: business.description ?? "",
    phone: business.phone ?? "",
    email: business.email ?? "",
    website: business.website ?? "",
    address: business.address ?? "",
    city: business.city ?? "",
    region: business.region ?? "",
    postalCode: business.postal_code ?? "",
    country: business.country ?? "",
    timezone: business.timezone,
    bookingMode: business.booking_mode,
    leadTimeMin: business.lead_time_min,
    horizonDays: business.horizon_days,
    bufferMin: business.buffer_min,
    slotStepMin: business.slot_step_min,
  };
}

/** "example.com" -> "https://example.com/"; null when it isn't a web address. */
function normalizeWebsite(value: string): string | null | undefined {
  const text = value.trim();
  if (!text) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the saved value selectable even when it isn't one of the presets. */
function withCurrent<T extends number>(options: readonly T[], current: number): number[] {
  return [...new Set([...options, current])].sort((a, b) => a - b);
}

export function ProfileEditor({ business, onSaved }: { business: BusinessRow; onSaved: (b: BusinessRow) => void }) {
  const origin = useOrigin();
  const [draft, setDraft] = useState<Draft>(() => toDraft(business));
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const zones = useMemo(() => timeZoneOptions(business.timezone), [business.timezone]);
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setState({ kind: "idle" });
  };
  const slugOk = SLUG_PATTERN.test(draft.slug);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const website = normalizeWebsite(draft.website);
    if (website === undefined) {
      setState({ kind: "error", message: "The website must be a web address, like example.com." });
      return;
    }
    if (!slugOk) {
      setState({ kind: "error", message: "Fix the page address first." });
      return;
    }
    setState({ kind: "saving" });
    const { data, error } = await backend()
      .from("businesses")
      .update({
        name: draft.name.trim(),
        slug: draft.slug,
        category: draft.category,
        description: orNull(draft.description),
        phone: orNull(draft.phone),
        email: orNull(draft.email),
        website,
        address: orNull(draft.address),
        city: orNull(draft.city),
        region: orNull(draft.region),
        postal_code: orNull(draft.postalCode),
        country: orNull(draft.country),
        timezone: draft.timezone,
        booking_mode: draft.bookingMode,
        lead_time_min: draft.leadTimeMin,
        horizon_days: draft.horizonDays,
        buffer_min: draft.bufferMin,
        slot_step_min: draft.slotStepMin,
      })
      .eq("id", business.id)
      .select()
      .single();
    if (error) {
      setState({ kind: "error", message: dataErrorMessage(error, "That page address is taken. Choose another.") });
      return;
    }
    onSaved(data);
    setDraft(toDraft(data));
    setState({ kind: "saved", message: "Profile saved." });
    void refreshPublicPage(business.id, data.slug !== business.slug ? business.slug : undefined);
  }

  return (
    <Section id="profile" title="Business profile" description="Shown on your booking page and to AI assistants.">
      <form onSubmit={submit} className="space-y-8">
        <fieldset className="space-y-4">
          <legend className="mb-1 text-sm font-semibold text-stone-700">About</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Business name">
              <input required maxLength={100} value={draft.name} onChange={(e) => set({ name: e.target.value })} className={INPUT} />
            </Field>
            <Field label="Category">
              <select value={draft.category} onChange={(e) => set({ category: e.target.value })} className={INPUT}>
                {!CATEGORIES.some((item) => item.value === draft.category) && (
                  <option value={draft.category}>{draft.category}</option>
                )}
                {CATEGORIES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field
            label="Page address"
            hint={
              slugOk
                ? `${origin}/b/${draft.slug}${draft.slug !== business.slug ? ". Links to the old address will stop working." : ""}`
                : "Lowercase letters, numbers and hyphens; it can't start or end with a hyphen."
            }
          >
            <input
              required
              maxLength={50}
              value={draft.slug}
              onChange={(e) => set({ slug: e.target.value.toLowerCase() })}
              aria-invalid={!slugOk}
              className={INPUT}
            />
          </Field>
          <Field label="Description" hint="A few sentences about what you do. Plain text, up to 1,000 characters.">
            <textarea
              rows={4}
              maxLength={1000}
              value={draft.description}
              onChange={(e) => set({ description: e.target.value })}
              className={INPUT}
            />
          </Field>
        </fieldset>

        <fieldset className="space-y-4">
          <legend className="mb-1 text-sm font-semibold text-stone-700">Contact and location</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Phone">
              <input type="tel" maxLength={40} value={draft.phone} onChange={(e) => set({ phone: e.target.value })} className={INPUT} />
            </Field>
            <Field label="Email">
              <input type="email" maxLength={200} value={draft.email} onChange={(e) => set({ email: e.target.value })} className={INPUT} />
            </Field>
            <Field label="Website">
              <input maxLength={300} value={draft.website} onChange={(e) => set({ website: e.target.value })} className={INPUT} />
            </Field>
          </div>
          <Field label="Street address">
            <input maxLength={200} value={draft.address} onChange={(e) => set({ address: e.target.value })} className={INPUT} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="City">
              <input maxLength={100} value={draft.city} onChange={(e) => set({ city: e.target.value })} className={INPUT} />
            </Field>
            <Field label="State or region">
              <input maxLength={100} value={draft.region} onChange={(e) => set({ region: e.target.value })} className={INPUT} />
            </Field>
            <Field label="Postal code">
              <input maxLength={20} value={draft.postalCode} onChange={(e) => set({ postalCode: e.target.value })} className={INPUT} />
            </Field>
            <Field label="Country">
              <input maxLength={60} value={draft.country} onChange={(e) => set({ country: e.target.value })} className={INPUT} />
            </Field>
          </div>
        </fieldset>

        <fieldset className="space-y-4">
          <legend className="mb-1 text-sm font-semibold text-stone-700">Booking rules</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Time zone" hint="Your opening hours are in this zone.">
              <select value={draft.timezone} onChange={(e) => set({ timezone: e.target.value })} className={INPUT}>
                {zones.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="New bookings">
              <select value={draft.bookingMode} onChange={(e) => set({ bookingMode: e.target.value })} className={INPUT}>
                <option value="auto">Confirm automatically</option>
                <option value="approve">Wait for me to confirm</option>
              </select>
            </Field>
            <Field label="Minimum notice" hint="How soon before an appointment customers can still book it.">
              <select
                value={draft.leadTimeMin}
                onChange={(e) => set({ leadTimeMin: Number(e.target.value) })}
                className={INPUT}
              >
                {withCurrent(
                  LEAD_TIMES.map(([value]) => value),
                  draft.leadTimeMin,
                ).map((value) => (
                  <option key={value} value={value}>
                    {LEAD_TIMES.find(([preset]) => preset === value)?.[1] ?? `${value} minutes`}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Book up to" hint="How far ahead customers can book.">
              <select
                value={draft.horizonDays}
                onChange={(e) => set({ horizonDays: Number(e.target.value) })}
                className={INPUT}
              >
                {withCurrent(HORIZONS, draft.horizonDays).map((value) => (
                  <option key={value} value={value}>
                    {value} days ahead
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Break after each booking" hint="Kept free after every appointment.">
              <select value={draft.bufferMin} onChange={(e) => set({ bufferMin: Number(e.target.value) })} className={INPUT}>
                {withCurrent(BUFFERS, draft.bufferMin).map((value) => (
                  <option key={value} value={value}>
                    {value === 0 ? "None" : `${value} minutes`}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Start times every" hint="Appointments start on this grid from opening time.">
              <select value={draft.slotStepMin} onChange={(e) => set({ slotStepMin: Number(e.target.value) })} className={INPUT}>
                {withCurrent(STEPS, draft.slotStepMin).map((value) => (
                  <option key={value} value={value}>
                    {value} minutes
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" disabled={state.kind === "saving" || !draft.name.trim()}>
            {state.kind === "saving" ? "Saving…" : "Save profile"}
          </Button>
          <SaveMessage state={state} />
        </div>
      </form>
    </Section>
  );
}
