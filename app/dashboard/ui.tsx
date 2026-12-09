"use client";

import { useSyncExternalStore, type ComponentProps, type ReactNode } from "react";

// Small building blocks shared by the dashboard's editors.

/** Input styles without a width, for fields that set their own. */
export const FIELD =
  "rounded-lg border border-stone-300 bg-white px-3 py-2 text-base focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20 focus:outline-none disabled:bg-stone-100 sm:text-sm";
export const INPUT = `${FIELD} w-full`;

export function Section(props: {
  id: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={props.id} aria-labelledby={`${props.id}-title`} className="scroll-mt-6 rounded-xl border border-stone-200 bg-white">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-200 px-5 py-4 sm:px-6">
        <div>
          <h2 id={`${props.id}-title`} className="text-lg font-semibold">
            {props.title}
          </h2>
          {props.description && <p className="mt-0.5 text-sm text-stone-600">{props.description}</p>}
        </div>
        {props.actions}
      </header>
      <div className="px-5 py-5 sm:px-6">{props.children}</div>
    </section>
  );
}

export function Field(props: { label: string; hint?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <label className={`block ${props.className ?? ""}`}>
      <span className="mb-1.5 block text-sm font-medium">{props.label}</span>
      {props.children}
      {props.hint && <span className="mt-1 block text-xs text-stone-500">{props.hint}</span>}
    </label>
  );
}

const BUTTON = {
  primary: "bg-teal-800 text-white hover:bg-teal-900",
  secondary: "border border-stone-300 bg-white hover:border-stone-400",
  danger: "border border-red-200 bg-white text-red-800 hover:border-red-400",
  quiet: "text-stone-700 hover:bg-stone-100",
};

export function Button({
  variant = "primary",
  className,
  ...props
}: { variant?: keyof typeof BUTTON } & ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={`rounded-lg px-3.5 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${BUTTON[variant]} ${className ?? ""}`}
    />
  );
}

export type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; message?: string }
  | { kind: "error"; message: string };

export function SaveMessage({ state }: { state: SaveState }) {
  return (
    <span aria-live="polite" className="text-sm">
      {state.kind === "saved" && <span className="text-teal-800">{state.message ?? "Saved."}</span>}
      {state.kind === "error" && (
        <span role="alert" className="text-red-800">
          {state.message}
        </span>
      )}
    </span>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error"; children: ReactNode }) {
  return (
    <p
      role={tone === "error" ? "alert" : undefined}
      className={
        tone === "error"
          ? "rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900"
          : "rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm text-stone-700"
      }
    >
      {children}
    </p>
  );
}

interface DataError {
  code?: string;
  message?: string;
}

/** A plain sentence for a Data API error. `conflict` explains a 409 in context. */
export function dataErrorMessage(error: DataError, conflict?: string): string {
  switch (error.code) {
    case "WRITE_CONFLICT":
      return conflict ?? "That change clashes with something already saved.";
    case "23514":
      return "One of the values isn't allowed. Check the fields and try again.";
    case "22P02":
    case "22007":
    case "22008":
      return "One of the values isn't in the right format.";
    case "42501":
      return "You don't have permission to change this. Sign in again and retry.";
    case "DB_UNAVAILABLE":
      return "The database is restarting. Try again in a moment.";
  }
  if (!error.code) return "Can't reach the server. Check your connection and try again.";
  return "That didn't save. Try again.";
}

/** Empty text becomes null, so optional columns are cleared rather than set to "". */
export function orNull(value: string): string | null {
  const text = value.trim();
  return text ? text : null;
}

const noSubscription = () => () => {};

/** The page's origin, e.g. "https://example.com"; "" while prerendering. */
export function useOrigin(): string {
  return useSyncExternalStore(noSubscription, () => window.location.origin, () => "");
}

/** Every IANA time zone the browser knows, plus UTC and `current`. */
export function timeZoneOptions(current?: string): string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    // Very old browsers: the current zone and UTC still work.
  }
  const all = new Set(zones);
  all.add("UTC");
  if (current) all.add(current);
  return [...all].sort();
}

export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
