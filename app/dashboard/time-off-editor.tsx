"use client";

import { DateTime } from "luxon";
import { useEffect, useState, type FormEvent } from "react";
import { backend, type BusinessRow, type TimeOffRow } from "@/lib/backend-browser";
import { Button, dataErrorMessage, Field, INPUT, Notice, orNull, SaveMessage, Section, type SaveState } from "./ui";

// Whole days off (holidays, vacations), in the business's time zone. A day
// off runs from local midnight to the next local midnight, so it follows the
// business's clock on daylight-saving days too.

function label(row: TimeOffRow, zone: string): string {
  const start = DateTime.fromISO(row.starts_at, { zone });
  const end = DateTime.fromISO(row.ends_at, { zone });
  const wholeDays = start.equals(start.startOf("day")) && end.equals(end.startOf("day"));
  if (!wholeDays) {
    return `${start.toFormat("ccc, LLL d, h:mm a")} to ${end.toFormat("ccc, LLL d, h:mm a")}`;
  }
  const last = end.minus({ days: 1 });
  return last.hasSame(start, "day")
    ? start.toFormat("cccc, LLL d, yyyy")
    : `${start.toFormat("ccc, LLL d")} to ${last.toFormat("ccc, LLL d, yyyy")}`;
}

export function TimeOffEditor({ business }: { business: BusinessRow }) {
  const zone = business.timezone;
  const [rows, setRows] = useState<TimeOffRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  useEffect(() => {
    let active = true;
    backend()
      .from("time_off")
      .select("*")
      .eq("business_id", business.id)
      .gt("ends_at", new Date().toISOString())
      .order("starts_at")
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setLoadError(dataErrorMessage(error));
        else setRows(data);
      });
    return () => {
      active = false;
    };
  }, [business.id]);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const start = DateTime.fromISO(from, { zone }).startOf("day");
    const lastDay = DateTime.fromISO(to || from, { zone }).startOf("day");
    if (!start.isValid || !lastDay.isValid) {
      setState({ kind: "error", message: "Pick the first and last day off." });
      return;
    }
    if (lastDay < start) {
      setState({ kind: "error", message: "The last day can't be before the first day." });
      return;
    }
    setState({ kind: "saving" });
    const { data, error } = await backend()
      .from("time_off")
      .insert({
        business_id: business.id,
        starts_at: start.toISO()!,
        ends_at: lastDay.plus({ days: 1 }).startOf("day").toISO()!,
        note: orNull(note),
      })
      .select()
      .single();
    if (error) {
      setState({ kind: "error", message: dataErrorMessage(error) });
      return;
    }
    setRows((list) => [...(list ?? []), data].sort((a, b) => a.starts_at.localeCompare(b.starts_at)));
    setFrom("");
    setTo("");
    setNote("");
    setState({ kind: "saved", message: "Day off added. Those days no longer show open times." });
  }

  async function remove(row: TimeOffRow) {
    const { data, error } = await backend().from("time_off").delete().eq("id", row.id).select();
    if (error || !data?.length) {
      setState({ kind: "error", message: error ? dataErrorMessage(error) : "That day off wasn't removed. Reload and try again." });
      return;
    }
    setRows((list) => (list ?? []).filter((item) => item.id !== row.id));
    setState({ kind: "idle" });
  }

  return (
    <Section
      id="days-off"
      title="Days off"
      description={`Holidays and other days you're closed, in ${zone.replaceAll("_", " ")} time. Existing bookings stay as they are.`}
    >
      {loadError && <Notice tone="error">{loadError}</Notice>}
      {!rows && !loadError && <p className="text-sm text-stone-500">Loading days off…</p>}
      {rows && rows.length > 0 && (
        <ul className="mb-5 divide-y divide-stone-200 border-y border-stone-200">
          {rows.map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-4 py-2.5">
              <div className="min-w-0 text-sm">
                <p className="font-medium">{label(row, zone)}</p>
                {row.note && <p className="text-stone-600">{row.note}</p>}
              </div>
              <Button variant="quiet" onClick={() => remove(row)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {rows && rows.length === 0 && <p className="mb-5 text-sm text-stone-600">No days off coming up.</p>}

      <form onSubmit={add} className="grid gap-4 sm:grid-cols-[10rem_10rem_1fr_auto] sm:items-end">
        <Field label="First day">
          <input type="date" required value={from} onChange={(event) => setFrom(event.target.value)} className={INPUT} />
        </Field>
        <Field label="Last day">
          <input
            type="date"
            min={from || undefined}
            value={to}
            placeholder="Same day"
            onChange={(event) => setTo(event.target.value)}
            className={INPUT}
          />
        </Field>
        <Field label="Note (optional)">
          <input maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} className={INPUT} />
        </Field>
        <Button type="submit" variant="secondary" disabled={state.kind === "saving" || !from}>
          Add day off
        </Button>
      </form>
      <div className="mt-3">
        <SaveMessage state={state} />
      </div>
    </Section>
  );
}
