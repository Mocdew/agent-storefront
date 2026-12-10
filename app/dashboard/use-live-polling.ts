"use client";

import { useEffect, useRef, useState } from "react";
import { LivePoller, type PollState } from "@/lib/live-poller";

// Calls `poll` every 10 seconds while the tab is visible and the owner has
// been active in the last 10 minutes (lib/live-poller.ts has the rules).

const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "scroll", "wheel", "touchstart"] as const;

export function useLivePolling(poll: () => void): PollState {
  const pollRef = useRef(poll);
  useEffect(() => {
    pollRef.current = poll;
  }, [poll]);
  const [state, setState] = useState<PollState>("live");

  useEffect(() => {
    const poller = new LivePoller({
      poll: () => pollRef.current(),
      onState: setState,
      visible: document.visibilityState === "visible",
    });
    const onActivity = () => poller.activity();
    const onVisibility = () => poller.setVisible(document.visibilityState === "visible");
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    poller.start();
    return () => {
      poller.stop();
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return state;
}
