"use client";

import { useEffect, useState } from "react";
import { backend, refreshPublicPage } from "@/lib/backend-browser";
import { WEEKDAYS } from "@/lib/text";
import { Button, dataErrorMessage, FIELD, Notice, SaveMessage, Section, type SaveState } from "./ui";

// The weekly opening hours. The whole week is saved at once through
// public.replace_weekly_hours(), so a half-saved week never goes live.

interface Span {
  opens: string; // "HH:MM" as <input type="time"> gives it
  closes: string; // "00:00" here means midnight at the end of the day
}

type Week = Record<number, Span[]>;

const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const EMPTY_WEEK: Week = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
const DEFAULT_SPAN: Span = { opens: "09:00", closes: "17:00" };

/** Minutes after midnight; a closing time of 00:00 is the end of the day. */
function minutes(clock: string, closing: boolean): number {
  const [hours, mins] = clock.split(":").map(Number);
  const value = hours * 60 + mins;
  return closing && value === 0 ? 24 * 60 : value;
}

/** A suggested second span an hour after `span` closes, or null late in the day. */
function nextSpan(span: Span): Span | null {
  const start = minutes(span.closes, true) + 60;
  if (!span.closes || start >= 24 * 60) return null;
  const end = Math.min(start + 4 * 60, 24 * 60);
  return { opens: clock(start), closes: clock(end % (24 * 60)) };
}

function clock(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** A sentence for the first problem in one day's windows, or null. */
function problemIn(spans: Span[]): string | null {
  const sorted = [...spans].sort((a, b) => minutes(a.opens, false) - minutes(b.opens, false));
  for (const [i, span] of sorted.entries()) {
    if (!span.opens || !span.closes) return "Enter both times.";
    if (minutes(span.opens, false) >= minutes(span.closes, true)) return "Closing time must be after opening time.";
    const next = sorted[i + 1];
    if (next && minutes(next.opens, false) < minutes(span.closes, true)) return "These times overlap.";
  }
  return null;
}

export function HoursEditor({ businessId }: { businessId: string }) {
  const [saved, setSaved] = useState<Week | null>(null);
  const [week, setWeek] = useState<Week>(EMPTY_WEEK);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  useEffect(() => {
    let active = true;
    backend()
      .from("weekly_hours")
      .select("weekday, opens, closes")
      .eq("business_id", businessId)
      .order("weekday")
      .order("opens")
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setLoadError(dataErrorMessage(error));
          return;
        }
        const loaded: Week = structuredClone(EMPTY_WEEK);
        for (const row of data) {
          loaded[row.weekday].push({
            opens: row.opens.slice(0, 5),
            closes: row.closes.startsWith("24:") ? "00:00" : row.closes.slice(0, 5),
          });
        }
        setSaved(loaded);
        setWeek(loaded);
      });
    return () => {
      active = false;
    };
  }, [businessId]);

  const problems = Object.fromEntries(DISPLAY_ORDER.map((day) => [day, problemIn(week[day])]));
  const hasProblem = Object.values(problems).some(Boolean);
  const changed = saved != null && JSON.stringify(saved) !== JSON.stringify(week);

  function update(day: number, spans: Span[]) {
    setWeek((current) => ({ ...current, [day]: spans }));
    setState({ kind: "idle" });
  }

  function copyMondayToWeekdays() {
    setWeek((current) => ({ ...current, 2: [...current[1]], 3: [...current[1]], 4: [...current[1]], 5: [...current[1]] }));
    setState({ kind: "idle" });
  }

  async function save() {
    if (hasProblem) return;
    setState({ kind: "saving" });
    const hours = DISPLAY_ORDER.flatMap((weekday) =>
      week[weekday].map((span) => ({
        weekday,
        opens: span.opens,
        closes: span.closes === "00:00" ? "24:00" : span.closes,
      })),
    );
    const { error } = await backend().rpc("replace_weekly_hours", { p_business_id: businessId, p_hours: hours });
    if (error) {
      setState({ kind: "error", message: dataErrorMessage(error, "Some of these times overlap. Check each day.") });
      return;
    }
    setSaved(week);
    setState({ kind: "saved", message: "Hours saved." });
    void refreshPublicPage(businessId);
  }

  return (
    <Section
      id="hours"
      title="Opening hours"
      description="When customers can book. Add a second time on a day for a lunch break."
    >
      {loadError && <Notice tone="error">{loadError}</Notice>}
      {!saved && !loadError && <p className="text-sm text-stone-500">Loading hours…</p>}
      {saved && (
        <>
          <ul className="divide-y divide-stone-200">
            {DISPLAY_ORDER.map((day) => {
              const spans = week[day];
              const open = spans.length > 0;
              return (
                <li key={day} className="grid gap-3 py-3 sm:grid-cols-[9rem_1fr]">
                  <label className="flex h-9 items-center gap-2 text-sm font-medium">
                    <input
                      type="checkbox"
                      checked={open}
                      onChange={(event) => update(day, event.target.checked ? [DEFAULT_SPAN] : [])}
                      className="size-4 accent-teal-800"
                    />
                    {WEEKDAYS[day]}
                  </label>
                  <div className="space-y-2">
                    {!open && <p className="flex h-9 items-center text-sm text-stone-500">Closed</p>}
                    {spans.map((span, index) => (
                      <div key={index} className="flex flex-wrap items-center gap-2">
                        <input
                          type="time"
                          step={300}
                          required
                          value={span.opens}
                          aria-label={`${WEEKDAYS[day]} opens`}
                          onChange={(event) =>
                            update(day, spans.map((s, i) => (i === index ? { ...s, opens: event.target.value } : s)))
                          }
                          className={`${FIELD} w-36`}
                        />
                        <span className="text-sm text-stone-500">to</span>
                        <input
                          type="time"
                          step={300}
                          required
                          value={span.closes}
                          aria-label={`${WEEKDAYS[day]} closes`}
                          onChange={(event) =>
                            update(day, spans.map((s, i) => (i === index ? { ...s, closes: event.target.value } : s)))
                          }
                          className={`${FIELD} w-36`}
                        />
                        <Button
                          variant="quiet"
                          aria-label={`Remove ${WEEKDAYS[day]} ${span.opens} to ${span.closes}`}
                          onClick={() => update(day, spans.filter((_, i) => i !== index))}
                        >
                          Remove
                        </Button>
                        {index === spans.length - 1 && nextSpan(span) && (
                          <Button variant="quiet" onClick={() => update(day, [...spans, nextSpan(span)!])}>
                            Add time
                          </Button>
                        )}
                      </div>
                    ))}
                    {problems[day] && <p className="text-sm text-red-800">{problems[day]}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-stone-500">To stay open until midnight, set the closing time to 12:00 AM.</p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button onClick={save} disabled={!changed || hasProblem || state.kind === "saving"}>
              {state.kind === "saving" ? "Saving…" : "Save hours"}
            </Button>
            <Button variant="secondary" onClick={copyMondayToWeekdays} disabled={week[1].length === 0}>
              Copy Monday to Tuesday–Friday
            </Button>
            {changed && state.kind === "idle" && <span className="text-sm text-stone-600">Unsaved changes</span>}
            <SaveMessage state={state} />
          </div>
        </>
      )}
    </Section>
  );
}
