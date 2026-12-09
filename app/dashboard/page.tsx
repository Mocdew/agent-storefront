import type { Metadata } from "next";
import { Dashboard } from "./dashboard";

// A static shell: the owner's data loads in the browser, straight from the
// backend's Data API with the owner's JWT, so this page costs no server
// compute after the build.

export const metadata: Metadata = {
  title: "Dashboard",
  robots: { index: false },
};

export default function DashboardPage() {
  return <Dashboard />;
}
