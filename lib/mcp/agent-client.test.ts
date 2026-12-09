import { describe, expect, it } from "vitest";
import { agentClientName } from "./agent-client";

describe("agentClientName", () => {
  it("uses the clientInfo name and version", () => {
    expect(agentClientName({ name: "claude-ai", version: "1.2.0" }, "Mozilla/5.0")).toBe("claude-ai/1.2.0");
    expect(agentClientName({ name: " claude-ai " }, "Mozilla/5.0")).toBe("claude-ai");
  });

  it("falls back to the User-Agent", () => {
    expect(agentClientName(undefined, "Claude-User/1.0")).toBe("Claude-User/1.0");
    expect(agentClientName({ name: "" }, "Claude-User/1.0")).toBe("Claude-User/1.0");
    expect(agentClientName({ name: 42 }, "Claude-User/1.0")).toBe("Claude-User/1.0");
    expect(agentClientName("claude-ai", "Claude-User/1.0")).toBe("Claude-User/1.0");
  });

  it("strips control characters and keeps at most 100 characters", () => {
    expect(agentClientName({ name: "evil\nname", version: "1\t0" }, null)).toBe("evil name/1 0");
    expect(agentClientName(undefined, `Agent ${"x".repeat(200)}`)).toHaveLength(100);
  });

  it("returns null when the caller is anonymous", () => {
    expect(agentClientName(undefined, null)).toBeNull();
    expect(agentClientName(null, "  \u0000 ")).toBeNull();
  });
});
