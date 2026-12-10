import { describe, expect, it } from "vitest";
import { assistantKey, assistantLabel, mergeAssistantStats } from "./assistants";

describe("assistant names", () => {
  it("drops the version", () => {
    expect(assistantKey("Anthropic/ClaudeAI/1.0.0")).toBe("Anthropic/ClaudeAI");
    expect(assistantKey("claude-ai/0.1.0")).toBe("claude-ai");
    expect(assistantKey("python-httpx/0.27.0")).toBe("python-httpx");
    expect(assistantKey("my-agent/v2")).toBe("my-agent");
    expect(assistantKey("agent/1.2.3-beta.1")).toBe("agent");
    expect(assistantKey("node")).toBe("node");
    expect(assistantKey(" spaced/1.0 ")).toBe("spaced");
  });

  it("names an assistant that sent nothing, and shortens a long User-Agent", () => {
    expect(assistantLabel(null)).toBe("Unnamed assistant");
    expect(assistantLabel("")).toBe("Unnamed assistant");
    const label = assistantLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15");
    expect(label).toHaveLength(40);
    expect(label.endsWith("…")).toBe(true);
  });
});

describe("mergeAssistantStats", () => {
  it("adds up an assistant's versions and keeps its latest call", () => {
    const merged = mergeAssistantStats([
      { agent_client: "claude-ai/0.1.0", calls: 4, availability_checks: 2, bookings: 1, last_seen_at: "2026-12-01T10:00:00Z" },
      { agent_client: "claude-ai/0.2.0", calls: 3, availability_checks: 1, bookings: 1, last_seen_at: "2026-12-03T10:00:00Z" },
      { agent_client: "other/1.0", calls: 20, availability_checks: 10, bookings: 0, last_seen_at: "2026-12-04T10:00:00Z" },
      { agent_client: "", calls: 1, availability_checks: 0, bookings: 0, last_seen_at: null },
    ]);
    expect(merged).toEqual([
      { key: "claude-ai", label: "claude-ai", calls: 7, availabilityChecks: 3, bookings: 2, lastSeenAt: "2026-12-03T10:00:00Z" },
      { key: "other", label: "other", calls: 20, availabilityChecks: 10, bookings: 0, lastSeenAt: "2026-12-04T10:00:00Z" },
      { key: "", label: "Unnamed assistant", calls: 1, availabilityChecks: 0, bookings: 0, lastSeenAt: null },
    ]);
  });

  it("counts a booking made by an assistant with no logged calls", () => {
    const merged = mergeAssistantStats([
      { agent_client: "quiet/1.0", calls: 0, availability_checks: 0, bookings: 1, last_seen_at: "2026-12-02T09:00:00Z" },
    ]);
    expect(merged[0]).toMatchObject({ label: "quiet", bookings: 1, calls: 0 });
  });
});
