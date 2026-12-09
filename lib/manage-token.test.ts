import { describe, expect, it } from "vitest";
import { signManageToken, verifyManageToken } from "./manage-token";

const SECRET = "0123456789abcdef".repeat(4);
const OTHER_SECRET = "fedcba9876543210".repeat(4);
const ID = "3f2c1b9e-8d7a-4c6b-9e5f-1a2b3c4d5e6f";

describe("manage link tokens", () => {
  it("round-trips a booking id in 43 URL-safe characters", () => {
    const token = signManageToken(ID, SECRET);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verifyManageToken(token, SECRET)).toBe(ID);
    expect(signManageToken(ID, SECRET)).toBe(token); // deterministic
  });

  it("gives an upper-case id back in lower case", () => {
    expect(verifyManageToken(signManageToken(ID.toUpperCase(), SECRET), SECRET)).toBe(ID);
  });

  it("rejects a token signed with another secret", () => {
    expect(verifyManageToken(signManageToken(ID, OTHER_SECRET), SECRET)).toBeNull();
  });

  it("rejects a token with any character changed", () => {
    const token = signManageToken(ID, SECRET);
    for (let i = 0; i < token.length; i++) {
      const changed = token.slice(0, i) + (token[i] === "A" ? "B" : "A") + token.slice(i + 1);
      expect(verifyManageToken(changed, SECRET), `position ${i}`).toBeNull();
    }
  });

  it("rejects a token for another booking spliced with this one's tag", () => {
    const mine = signManageToken(ID, SECRET);
    const theirs = signManageToken("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", SECRET);
    const spliced = Buffer.concat([
      Buffer.from(theirs, "base64url").subarray(0, 16),
      Buffer.from(mine, "base64url").subarray(16),
    ]).toString("base64url");
    expect(verifyManageToken(spliced, SECRET)).toBeNull();
  });

  it("rejects malformed tokens", () => {
    const token = signManageToken(ID, SECRET);
    for (const bad of ["", "short", `${token}A`, token.slice(1), `${token.slice(0, 42)}=`, token.replace(/[-_]/g, "+")]) {
      if (bad === token) continue;
      expect(verifyManageToken(bad, SECRET), JSON.stringify(bad)).toBeNull();
    }
  });

  it("refuses short secrets and ids that aren't UUIDs", () => {
    expect(() => signManageToken(ID, "too-short")).toThrow(/at least 32/);
    expect(() => verifyManageToken("x".repeat(43), "too-short")).toThrow(/at least 32/);
    expect(() => signManageToken("not-a-booking-id", SECRET)).toThrow();
  });
});
