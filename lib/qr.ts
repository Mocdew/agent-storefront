import { encode } from "uqr";

// QR codes for the shop-window sign and the owner's kit, drawn as one SVG
// path (one square per dark module), so they print sharp at any size and need
// no image files. Error correction "M" survives a scuffed or slightly
// covered sign; the URLs here are short, so the code stays small.

export interface QrShape {
  /** Width and height in modules, quiet zone included. */
  size: number;
  /** SVG path data, one unit per module. */
  path: string;
}

export function qrShape(text: string, border = 4): QrShape {
  const { data, size } = encode(text, { ecc: "M", border });
  const parts: string[] = [];
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!data[y][x]) {
        x++;
        continue;
      }
      // Run of dark modules on this row, as one rectangle.
      let run = 1;
      while (x + run < size && data[y][x + run]) run++;
      parts.push(`M${x} ${y}h${run}v1h-${run}z`);
      x += run;
    }
  }
  return { size, path: parts.join("") };
}

/** A standalone SVG file, for downloading. */
export function qrSvg(text: string, { title }: { title?: string } = {}): string {
  const { size, path } = qrShape(text);
  const escaped = (title ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * 10}" height="${size * 10}" shape-rendering="crispEdges">`,
    escaped ? `<title>${escaped}</title>` : "",
    `<rect width="${size}" height="${size}" fill="#fff"/>`,
    `<path d="${path}" fill="#000"/>`,
    `</svg>`,
  ].join("");
}
