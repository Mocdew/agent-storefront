import { encode } from "uqr";
import { describe, expect, it } from "vitest";
import { qrShape, qrSvg } from "./qr";

describe("QR codes", () => {
  it("draws exactly the dark modules", () => {
    const text = "https://example.com/b/maria-barbers";
    const { size, path } = qrShape(text);
    const { data } = encode(text, { ecc: "M", border: 4 });
    expect(size).toBe(data.length);
    const drawn = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
    for (const [, x, y, run] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
      for (let i = 0; i < Number(run); i++) drawn[Number(y)][Number(x) + i] = true;
    }
    expect(drawn).toEqual(data);
  });

  it("leaves a quiet zone of 4 modules", () => {
    const { size, path } = qrShape("hello");
    for (const [, x, y] of path.matchAll(/M(\d+) (\d+)/g)) {
      expect(Number(x)).toBeGreaterThanOrEqual(4);
      expect(Number(y)).toBeGreaterThanOrEqual(4);
      expect(Number(x)).toBeLessThan(size - 4);
      expect(Number(y)).toBeLessThan(size - 4);
    }
  });

  it("writes a standalone SVG with an escaped title", () => {
    const svg = qrSvg("https://example.com", { title: "Fade & <Co>" });
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain("<title>Fade &amp; &lt;Co&gt;</title>");
    expect(svg.endsWith("</svg>")).toBe(true);
  });
});
