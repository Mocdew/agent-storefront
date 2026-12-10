// The demo (scripts/demo-seed.sql, /demo): made-up businesses anyone can book
// to try the product, and a public, read-only owner view of them.

/** The demo business the home page sends visitors to. */
export const FEATURED_DEMO_SLUG = "demo-marias-barbershop";

/**
 * How /demo shows a customer: first name and initial ("Ana R."). Visitors
 * type real names into demo bookings, and /demo is public, so it never shows
 * more, nor any contact, note or confirmation code. Only letters, apostrophes
 * and hyphens are kept, at most 15 of them, so a "name" can't carry a link.
 */
export function shortName(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => [...word.replace(/[^\p{L}\p{M}'’-]/gu, "")])
    .filter((letters) => letters.some((char) => /\p{L}/u.test(char)));
  if (words.length === 0) return "Customer";
  const first = words[0].slice(0, 15).join("");
  if (words.length === 1) return first;
  const initial = words[words.length - 1].find((char) => /\p{L}/u.test(char))?.toUpperCase();
  return initial ? `${first} ${initial}.` : first;
}

/** Assistants /demo names; any other name reads "Other assistant". */
const KNOWN_ASSISTANTS: [RegExp, string][] = [
  [/^sample assistant\b/i, "Sample assistant"],
  [/claude|anthropic/i, "Claude"],
  [/chatgpt|openai/i, "ChatGPT"],
  [/gemini|google/i, "Gemini"],
  [/copilot|vscode|visual studio code/i, "GitHub Copilot"],
  [/cursor/i, "Cursor"],
  [/inspector/i, "MCP Inspector"],
  [/perplexity/i, "Perplexity"],
  [/mistral|le ?chat/i, "Le Chat"],
];

/**
 * The name /demo shows for an assistant. The name is whatever the caller sent,
 * and /demo is public and linked from the home page, so it shows only names
 * from a fixed list: anyone could otherwise put their own text there for 30
 * days with one tool call.
 */
export function demoAssistantName(client: string | null): string | null {
  if (!client) return null;
  return KNOWN_ASSISTANTS.find(([pattern]) => pattern.test(client))?.[1] ?? "Other assistant";
}
