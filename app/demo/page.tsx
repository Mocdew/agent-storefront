import type { Metadata } from "next";
import { DemoOwnerView } from "./demo-view";

// /demo: what an owner sees, on made-up demo businesses, with no sign-up.
// The page is static; its data comes from /api/demo, which the edge caches.

export const metadata: Metadata = {
  title: "Demo: the owner's view",
  description:
    "A read-only owner dashboard for demo businesses: bookings as they arrive, the AI assistant badge, and per-assistant stats.",
};

export default function DemoPage() {
  return <DemoOwnerView />;
}
