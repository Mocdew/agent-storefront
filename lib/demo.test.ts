import { describe, expect, it } from "vitest";
import { shortName } from "./demo";

describe("shortName", () => {
  it("keeps the first name and the last name's initial", () => {
    expect(shortName("Ana Ruiz")).toBe("Ana R.");
    expect(shortName("  maría josé de la cruz ")).toBe("maría C.");
    expect(shortName("Cher")).toBe("Cher");
    expect(shortName("   ")).toBe("Customer");
    expect(shortName("Émile Zola")).toBe("Émile Z.");
  });

  it("shortens a very long first word", () => {
    expect(shortName(`${"x".repeat(50)} Smith`)).toBe(`${"x".repeat(20)} S.`);
  });
});
