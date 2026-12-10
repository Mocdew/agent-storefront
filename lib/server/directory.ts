import "server-only";
import type { DirectoryEntry } from "@/lib/llms-txt";
import { cleanText } from "@/lib/text";
import { database } from "./db";

// Published businesses, for /llms.txt. Runs as amplify_admin and returns only
// what the booking pages already show.

export async function listPublishedBusinesses(limit = 200): Promise<DirectoryEntry[]> {
  const db = await database();
  const { rows } = await db.query<{ slug: string; name: string; category: string; city: string | null; region: string | null }>(
    `select slug, name, category, city, region
       from public.businesses
      where published
      order by name, slug
      limit $1`,
    [limit],
  );
  return rows.map((row) => ({
    slug: row.slug,
    name: cleanText(row.name, 100) ?? row.slug,
    category: row.category,
    city: cleanText(row.city, 100),
    region: cleanText(row.region, 100),
    demo: false,
  }));
}
