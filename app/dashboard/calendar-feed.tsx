"use client";

import { useEffect, useState } from "react";
import { backend, type BusinessRow } from "@/lib/backend-browser";
import { Button, Notice, Section } from "./ui";

// The calendar feed link (/calendar/<token>.ics). Only the server can sign
// the link, so every action goes through /api/owner/calendar with the
// owner's JWT.

interface FeedState {
  on: boolean;
  url: string | null;
}

type Action = "show" | "new" | "off";

async function callFeed(businessId: string, action: Action): Promise<FeedState> {
  const { data } = await backend().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sign in again to manage your calendar link.");
  const response = await fetch("/api/owner/calendar", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ businessId, action }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(body?.message ?? "That didn't work. Try again in a moment.");
  }
  return body as FeedState;
}

export function CalendarFeed({ business }: { business: BusinessRow }) {
  const [feed, setFeed] = useState<FeedState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    callFeed(business.id, "show").then(
      (state) => active && setFeed(state),
      (failure: Error) => active && setError(failure.message),
    );
    return () => {
      active = false;
    };
  }, [business.id]);

  async function change(action: Exclude<Action, "show">) {
    if (action === "new" && feed?.on && !window.confirm("Make a new link? The current link stops working, so calendars using it stop updating.")) {
      return;
    }
    if (action === "off" && !window.confirm("Turn off the calendar feed? The link stops working, so calendars using it stop updating.")) {
      return;
    }
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      setFeed(await callFeed(business.id, action));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!feed?.url) return;
    try {
      await navigator.clipboard.writeText(feed.url);
      setCopied(true);
    } catch {
      setError("Couldn't copy. Select the link and copy it yourself.");
    }
  }

  const webcal = feed?.url?.replace(/^https?:\/\//, "webcal://");

  return (
    <Section
      id="calendar"
      title="Calendar feed"
      description="See your bookings in Google Calendar, Apple Calendar or Outlook, next to the rest of your day."
    >
      {error && <Notice tone="error">{error}</Notice>}
      {!feed && !error && <p className="text-sm text-stone-500">Loading…</p>}
      {feed && !feed.on && (
        <div className="space-y-3">
          <p className="text-sm text-stone-700">
            Get a private link that your calendar app subscribes to. New bookings show up there on their own.
          </p>
          <Button onClick={() => change("new")} disabled={busy}>
            {busy ? "Creating…" : "Create a calendar link"}
          </Button>
        </div>
      )}
      {feed?.on && feed.url && (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              readOnly
              value={feed.url}
              aria-label="Your calendar link"
              onFocus={(event) => event.currentTarget.select()}
              className="w-full min-w-0 rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 font-mono text-xs text-stone-700"
            />
            <Button variant="secondary" onClick={copy} className="shrink-0">
              {copied ? "Copied" : "Copy link"}
            </Button>
          </div>
          <ul className="space-y-1.5 text-sm text-stone-700">
            <li>
              <span className="font-medium">Apple Calendar:</span>{" "}
              <a href={webcal} className="text-teal-800 underline underline-offset-2">
                subscribe on this device
              </a>
              .
            </li>
            <li>
              <span className="font-medium">Google Calendar:</span> on a computer, open Other calendars, choose “From URL”, and
              paste the link.
            </li>
            <li>
              <span className="font-medium">Outlook:</span> Add calendar, then “Subscribe from web”, and paste the link.
            </li>
          </ul>
          <p className="text-xs text-stone-500">
            Calendar apps check for changes every hour or so; Google can take longer. Anyone with this link can see your
            bookings, with customers’ names and contact details, so keep it to yourself. If it gets out, make a new link: the
            old one stops working.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => change("new")} disabled={busy}>
              Make a new link
            </Button>
            <Button variant="quiet" onClick={() => change("off")} disabled={busy}>
              Turn off
            </Button>
          </div>
        </div>
      )}
    </Section>
  );
}
