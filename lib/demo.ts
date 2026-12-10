// The demo (scripts/demo-seed.sql, /demo): made-up businesses anyone can book
// to try the product, and a public, read-only owner view of them.

/** The demo business the home page sends visitors to. */
export const FEATURED_DEMO_SLUG = "demo-marias-barbershop";

/**
 * How /demo shows a customer: first name and initial ("Ana R."). Visitors
 * type real names into demo bookings, and /demo is public, so it never shows
 * more, nor any contact, note or confirmation code.
 */
export function shortName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "Customer";
  const first = [...words[0]].slice(0, 20).join("");
  if (words.length === 1) return first;
  const initial = [...words[words.length - 1]][0]?.toUpperCase();
  return initial ? `${first} ${initial}.` : first;
}
