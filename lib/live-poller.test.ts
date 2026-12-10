import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDLE_AFTER_MS, LivePoller, POLL_INTERVAL_MS, type PollState } from "./live-poller";

describe("LivePoller", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(visible = true) {
    const poll = vi.fn();
    const states: PollState[] = [];
    const poller = new LivePoller({ poll, visible, onState: (state) => states.push(state) });
    poller.start();
    return { poll, states, poller };
  }

  it("polls every 10 seconds while the tab is visible", () => {
    const { poll, poller } = setup();
    expect(poll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(POLL_INTERVAL_MS - 1);
    expect(poll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(poll).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5 * POLL_INTERVAL_MS);
    expect(poll).toHaveBeenCalledTimes(6);
    expect(poller.state).toBe("live");
  });

  it("stops after 10 minutes without activity, and starts again at once on activity", () => {
    const { poll, states, poller } = setup();
    vi.advanceTimersByTime(IDLE_AFTER_MS + POLL_INTERVAL_MS);
    expect(poller.state).toBe("idle");
    // Polls up to the 10-minute mark, then none.
    const polled = poll.mock.calls.length;
    expect(polled).toBe(IDLE_AFTER_MS / POLL_INTERVAL_MS - 1);
    vi.advanceTimersByTime(60 * 60_000);
    expect(poll).toHaveBeenCalledTimes(polled);

    poller.activity();
    expect(poller.state).toBe("live");
    expect(poll).toHaveBeenCalledTimes(polled + 1);
    vi.advanceTimersByTime(POLL_INTERVAL_MS);
    expect(poll).toHaveBeenCalledTimes(polled + 2);
    expect(states).toEqual(["idle", "live"]);
  });

  it("keeps polling while the owner is active", () => {
    const { poll, poller } = setup();
    for (let minute = 0; minute < 30; minute++) {
      vi.advanceTimersByTime(60_000);
      poller.activity();
    }
    expect(poller.state).toBe("live");
    expect(poll).toHaveBeenCalledTimes(180);
  });

  it("doesn't poll while the tab is hidden, and polls at once when it's shown again", () => {
    const { poll, states, poller } = setup();
    vi.advanceTimersByTime(POLL_INTERVAL_MS);
    expect(poll).toHaveBeenCalledTimes(1);
    poller.setVisible(false);
    vi.advanceTimersByTime(60 * 60_000);
    expect(poll).toHaveBeenCalledTimes(1);
    expect(poller.state).toBe("hidden");

    poller.setVisible(true);
    expect(poll).toHaveBeenCalledTimes(2);
    expect(poller.state).toBe("live");
    vi.advanceTimersByTime(POLL_INTERVAL_MS);
    expect(poll).toHaveBeenCalledTimes(3);
    expect(states).toEqual(["hidden", "live"]);
  });

  it("doesn't poll again on activity just after a poll", () => {
    const { poll, poller } = setup();
    vi.advanceTimersByTime(POLL_INTERVAL_MS);
    poller.activity();
    poller.activity();
    expect(poll).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(POLL_INTERVAL_MS);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it("starts hidden in a background tab, and does nothing after stop()", () => {
    const { poll, poller } = setup(false);
    expect(poller.state).toBe("hidden");
    vi.advanceTimersByTime(60_000);
    expect(poll).not.toHaveBeenCalled();
    poller.stop();
    poller.setVisible(true);
    poller.activity();
    vi.advanceTimersByTime(60_000);
    expect(poll).not.toHaveBeenCalled();
  });
});
