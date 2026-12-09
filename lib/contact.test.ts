import { describe, expect, it } from "vitest";
import { sameContact } from "./contact";

describe("sameContact", () => {
  it("matches email addresses without case or surrounding spaces", () => {
    expect(sameContact("Ana.Ruiz@Example.com", "  ana.ruiz@example.com ")).toBe(true);
    expect(sameContact("ana@example.com", "ana@example.org")).toBe(false);
  });

  it("never matches an email address with a phone number", () => {
    expect(sameContact("5125550199@example.com", "512 555 0199")).toBe(false);
    expect(sameContact("512 555 0199", "5125550199@example.com")).toBe(false);
  });

  it("matches phone numbers however they're punctuated", () => {
    expect(sameContact("(512) 555-0199", "512.555.0199")).toBe(true);
    expect(sameContact("512-555-0199", "5125550199")).toBe(true);
  });

  it("allows a country code or a trunk 0 on one side", () => {
    expect(sameContact("+1 (512) 555-0199", "512 555 0199")).toBe(true);
    expect(sameContact("512 555 0199", "1-512-555-0199")).toBe(true);
    expect(sameContact("07700 900123", "+44 7700 900123")).toBe(true);
    expect(sameContact("+44 7700 900123", "07700 900123")).toBe(true);
  });

  it("rejects different numbers and short fragments", () => {
    expect(sameContact("512-555-0199", "512-555-0198")).toBe(false);
    expect(sameContact("+1 512 555 0199", "555 0199")).toBe(false); // the last 7 digits aren't enough
    expect(sameContact("+1 512 555 0199", "0199")).toBe(false);
    expect(sameContact("12-3456", "123456")).toBe(false);
  });

  it("rejects blanks", () => {
    expect(sameContact("", "")).toBe(false);
    expect(sameContact("512 555 0199", "   ")).toBe(false);
  });
});
