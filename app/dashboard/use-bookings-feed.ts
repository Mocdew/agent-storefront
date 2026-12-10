"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PollState } from "@/lib/live-poller";
import { useLivePolling } from "./use-live-polling";

// A bookings list that keeps itself current: loads once, then polls while the
// owner is watching (use-live-polling.ts), marks bookings that arrived since
// the page opened, and says when the list changed. The owner dashboard and
// the read-only demo share it with their own `load`.

export interface FeedRow {
  id: string;
  status: string;
}

export type FeedLoad<T> = () => Promise<{ data: T[] } | { error: string }>;

export interface BookingsFeed<T> {
  bookings: T[] | null;
  /** For changes the page makes itself, such as confirming a booking. */
  setBookings: (update: (list: T[] | null) => T[] | null) => void;
  error: string | null;
  setError: (message: string | null) => void;
  /** Ids of bookings that arrived after the first load. */
  fresh: ReadonlySet<string>;
  /** For a screen reader: "1 new booking." */
  announcement: string;
  live: PollState;
  refresh: () => Promise<void>;
}

function signature(list: FeedRow[]): string {
  return list.map((row) => `${row.id}:${row.status}`).join(",");
}

/** `key` names what is loaded (a business id): when it changes, the feed starts over. */
export function useBookingsFeed<T extends FeedRow>(key: string, load: FeedLoad<T>, onChange?: () => void): BookingsFeed<T> {
  const [bookings, setBookings] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState("");
  const loading = useRef(false);
  const seen = useRef<Set<string> | null>(null);
  const lastSignature = useRef<string | null>(null);
  // Read through refs, so new callbacks from the parent don't reload the list.
  const loadRef = useRef(load);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    loadRef.current = load;
    onChangeRef.current = onChange;
  }, [load, onChange]);

  const refresh = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const result = await loadRef.current();
      if ("error" in result) {
        setError(result.error);
        return;
      }
      const list = result.data;
      setError(null);
      setBookings(list);
      if (seen.current) {
        const added = list.filter((row) => !seen.current!.has(row.id));
        if (added.length) {
          setFresh((current) => new Set([...current, ...added.map((row) => row.id)]));
          setAnnouncement(added.length === 1 ? "1 new booking." : `${added.length} new bookings.`);
        }
      }
      seen.current = new Set([...(seen.current ?? []), ...list.map((row) => row.id)]);
      const next = signature(list);
      if (lastSignature.current !== null && next !== lastSignature.current) onChangeRef.current?.();
      lastSignature.current = next;
    } finally {
      loading.current = false;
    }
  }, []);

  useEffect(() => {
    seen.current = null;
    lastSignature.current = null;
    void refresh();
  }, [key, refresh]);

  const live = useLivePolling(() => void refresh());

  return { bookings, setBookings, error, setError, fresh, announcement, live, refresh };
}
