// The dashboard's "live" bookings (PLAN.md section 4). The Data API has no
// real-time subscriptions, so the dashboard polls: every 10 seconds, only
// while the tab is visible, and it stops after 10 minutes without the owner
// touching the page. Any activity, or coming back to the tab, starts it
// again. Each poll keeps the database awake, and an awake database uses up
// the free plan's BCU-hours (PLAN.md section 7), so a forgotten tab mustn't
// poll all day.
//
// No DOM here, so the timing is unit-tested; app/dashboard/use-live-polling.ts
// wires it to the page.

export const POLL_INTERVAL_MS = 10_000;
export const IDLE_AFTER_MS = 10 * 60_000;

/** live: polling; idle: stopped after no activity; hidden: the tab isn't visible. */
export type PollState = "live" | "idle" | "hidden";

export interface PollerClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface LivePollerOptions {
  /** Fetches fresh data. The caller ignores a call while its last one is still loading. */
  poll: () => void;
  onState?: (state: PollState) => void;
  visible: boolean;
  intervalMs?: number;
  idleMs?: number;
  clock?: PollerClock;
}

const systemClock: PollerClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class LivePoller {
  private readonly poll: () => void;
  private readonly onState: (state: PollState) => void;
  private readonly intervalMs: number;
  private readonly idleMs: number;
  private readonly clock: PollerClock;
  private visible: boolean;
  private timer: unknown = null;
  private lastActivity = 0;
  private lastPoll = 0;
  private current: PollState = "live";
  private running = false;

  constructor(options: LivePollerOptions) {
    this.poll = options.poll;
    this.onState = options.onState ?? (() => {});
    this.visible = options.visible;
    this.intervalMs = options.intervalMs ?? POLL_INTERVAL_MS;
    this.idleMs = options.idleMs ?? IDLE_AFTER_MS;
    this.clock = options.clock ?? systemClock;
  }

  get state(): PollState {
    return this.current;
  }

  /** Starts counting from now. The caller has just loaded its data, so the first poll is one interval away. */
  start(): void {
    this.running = true;
    this.lastActivity = this.lastPoll = this.clock.now();
    this.setState(this.visible ? "live" : "hidden");
    if (this.visible) this.schedule();
  }

  stop(): void {
    this.running = false;
    this.cancel();
  }

  /** The owner did something on the page: keep polling, or start again, polling at once if it's been a while. */
  activity(): void {
    if (!this.running) return;
    this.lastActivity = this.clock.now();
    if (!this.visible || this.timer !== null) return;
    this.setState("live");
    if (this.clock.now() - this.lastPoll >= this.intervalMs) this.pollNow();
    this.schedule();
  }

  setVisible(visible: boolean): void {
    if (!this.running || visible === this.visible) return;
    this.visible = visible;
    if (visible) {
      // Coming back to the tab counts as activity.
      this.activity();
    } else {
      this.cancel();
      this.setState("hidden");
    }
  }

  private tick(): void {
    this.timer = null;
    if (!this.running || !this.visible) return;
    if (this.clock.now() - this.lastActivity >= this.idleMs) {
      this.setState("idle");
      return;
    }
    this.pollNow();
    this.schedule();
  }

  private pollNow(): void {
    this.lastPoll = this.clock.now();
    this.poll();
  }

  private schedule(): void {
    if (this.timer === null) this.timer = this.clock.setTimeout(() => this.tick(), this.intervalMs);
  }

  private cancel(): void {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  private setState(state: PollState): void {
    if (state === this.current) return;
    this.current = state;
    this.onState(state);
  }
}
