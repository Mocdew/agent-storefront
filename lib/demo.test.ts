import { describe, expect, it } from "vitest";
import { demoAssistantName, shortName } from "./demo";

describe("shortName", () => {
  it("keeps the first name and the last name's initial", () => {
    expect(shortName("Ana Ruiz")).toBe("Ana R.");
    expect(shortName("  maría josé de la cruz ")).toBe("maría C.");
    expect(shortName("Cher")).toBe("Cher");
    expect(shortName("   ")).toBe("Customer");
    expect(shortName("Émile Zola")).toBe("Émile Z.");
  });

  it("shortens a very long first word", () => {
    expect(shortName(`${"x".repeat(50)} Smith`)).toBe(`${"x".repeat(15)} S.`);
  });

  it("keeps only letters, apostrophes and hyphens, so a name can't carry a link", () => {
    expect(shortName("bit.ly/free-money Smith")).toBe("bitlyfree-money S.");
    expect(shortName("https://evil.test")).not.toMatch(/[:/.]/);
    expect(shortName("Seán O'Brien")).toBe("Seán O.");
    expect(shortName("123 456")).toBe("Customer");
  });
});

describe("demoAssistantName", () => {
  it("names known assistants and calls the rest Other assistant", () => {
    expect(demoAssistantName("Anthropic/ClaudeAI/1.0.0")).toBe("Claude");
    expect(demoAssistantName("claude-ai/0.1.0")).toBe("Claude");
    expect(demoAssistantName("openai-mcp/1.0")).toBe("ChatGPT");
    expect(demoAssistantName("Sample assistant/1.0")).toBe("Sample assistant");
    expect(demoAssistantName("Buy cheap followers at spam.example")).toBe("Other assistant");
    expect(demoAssistantName(null)).toBeNull();
  });
});
