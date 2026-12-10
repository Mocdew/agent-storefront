"use client";

import { DateTime } from "luxon";
import { useEffect, useState } from "react";
import { mergeAssistantStats, type AssistantStats } from "@/lib/assistants";
import { backend, type BusinessRow } from "@/lib/backend-browser";
import { dataErrorMessage, Notice, Section } from "./ui";

// Which AI assistants called about the business in the last 30 days, and
// what came of it: the assistant_stats view (a security_invoker view over
// agent_events and bookings, so the owner's policies apply) plus a count of
// all bookings for comparison. It reloads when the bookings list changes
// (`version`), not on a timer of its own.

export interface AssistantTotals {
  assistants: AssistantStats[];
  allBookings: number;
}

export function AssistantStatsSection({
  business,
  version,
}: {
  business: BusinessRow;
  version: number;
}) {
  const [totals, setTotals] = useState<AssistantTotals | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const since = DateTime.now().minus({ days: 30 }).toUTC().toISO()!;
    Promise.all([
      backend()
        .from("assistant_stats")
        .select(
          "agent_client, calls, availability_checks, bookings, last_seen_at",
        )
        .eq("business_id", business.id),
      backend()
        .from("bookings")
        .select("id", { count: "exact", head: true })
        .eq("business_id", business.id)
        .gte("created_at", since),
    ]).then(([stats, all]) => {
      if (!active) return;
      const failed = stats.error ?? all.error;
      if (failed) {
        setError(dataErrorMessage(failed));
        return;
      }
      setError(null);
      setTotals({
        assistants: mergeAssistantStats(stats.data ?? []),
        allBookings: all.count ?? 0,
      });
    });
    return () => {
      active = false;
    };
  }, [business.id, version]);

  return (
    <Section
      id="assistants"
      title="AI assistants"
      description="Assistants that asked about your business or booked with it, in the last 30 days."
    >
      {error && <Notice tone="error">{error}</Notice>}
      {!totals && !error && <p className="text-sm text-stone-500">Loading…</p>}
      {totals && <AssistantStatsView totals={totals} />}
    </Section>
  );
}

/** The numbers and the per-assistant table; fetches nothing, so the demo shows it too. */
export function AssistantStatsView({ totals }: { totals: AssistantTotals }) {
  const assistants = totals.assistants;
  const viaAssistants = assistants.reduce((sum, row) => sum + row.bookings, 0);
  const checks = assistants.reduce(
    (sum, row) => sum + row.availabilityChecks,
    0,
  );

  return (
    <div className="space-y-5">
      <dl className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Bookings through an assistant"
          value={viaAssistants}
          detail={`of ${totals.allBookings} in all`}
        />
        <Stat
          label="Times checked"
          value={checks}
          detail="open times looked up"
        />
        <Stat
          label="Assistants"
          value={assistants.length}
          detail={assistants.length === 1 ? "has called" : "have called"}
        />
      </dl>

      {assistants.length === 0 ? (
        <p className="text-sm text-stone-600">
          No AI assistant has asked about your business yet. When one checks
          your open times or books, it shows up here.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead className="border-b border-stone-200 text-xs text-stone-500">
              <tr>
                <th scope="col" className="py-2 pr-4 font-medium">
                  Assistant
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">
                  Bookings
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">
                  Times checked
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">
                  All requests
                </th>
                <th scope="col" className="py-2 font-medium">
                  Last seen
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {assistants.map((row) => (
                <tr key={row.key}>
                  <th
                    scope="row"
                    className="max-w-56 truncate py-2 pr-4 font-medium"
                    title={row.key || undefined}
                  >
                    {row.label}
                  </th>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {row.bookings}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {row.availabilityChecks}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {row.calls}
                  </td>
                  <td className="py-2 text-stone-600">
                    {row.lastSeenAt
                      ? DateTime.fromISO(row.lastSeenAt).toRelative()
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-stone-500">
        Searches that list your business among others aren’t counted here yet.
        An assistant’s name is the one it sends.
      </p>
    </div>
  );
}

function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: number;
  detail: string;
}) {
  return (
    <div className="rounded-lg border border-stone-200 px-4 py-3">
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
      <dd className="text-xs text-stone-500">{detail}</dd>
    </div>
  );
}
