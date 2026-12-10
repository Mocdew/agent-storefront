"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { backend, refreshPublicPage, type BusinessRow } from "@/lib/backend-browser";
import { PRODUCT_NAME } from "@/lib/product";
import { AssistantStatsSection } from "./assistant-stats";
import { BookingsList } from "./bookings-list";
import { CalendarFeed } from "./calendar-feed";
import { CreateBusiness } from "./create-business";
import { HoursEditor } from "./hours-editor";
import { Kit } from "./kit";
import { ProfileEditor } from "./profile-editor";
import { ServicesEditor } from "./services-editor";
import { TimeOffEditor } from "./time-off-editor";
import { Button, dataErrorMessage, Notice } from "./ui";

type Load =
  | { status: "checking" }
  | { status: "error"; message: string }
  | { status: "ready"; email: string; business: BusinessRow | null };

const SECTIONS = [
  { id: "bookings", label: "Bookings" },
  { id: "assistants", label: "AI assistants" },
  { id: "calendar", label: "Calendar" },
  { id: "kit", label: "Your kit" },
  { id: "services", label: "Services" },
  { id: "hours", label: "Hours" },
  { id: "days-off", label: "Days off" },
  { id: "profile", label: "Profile" },
];

export function Dashboard() {
  const router = useRouter();
  const [load, setLoad] = useState<Load>({ status: "checking" });

  useEffect(() => {
    let active = true;
    (async () => {
      const { data } = await backend().auth.getSession();
      if (!active) return;
      if (!data.session) {
        router.replace("/login");
        return;
      }
      const email = data.session.user.email ?? "";
      const { data: rows, error } = await backend()
        .from("businesses")
        .select("*")
        .order("created_at")
        .limit(1);
      if (!active) return;
      if (error) setLoad({ status: "error", message: dataErrorMessage(error) });
      else setLoad({ status: "ready", email, business: rows[0] ?? null });
    })();
    return () => {
      active = false;
    };
  }, [router]);

  async function signOut() {
    await backend().auth.signOut();
    router.replace("/login");
  }

  function setBusiness(business: BusinessRow) {
    setLoad((current) => (current.status === "ready" ? { ...current, business } : current));
  }

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-3">
          <Link href="/" className="text-sm font-semibold tracking-wide text-teal-800 uppercase">
            {PRODUCT_NAME}
          </Link>
          {load.status === "ready" && (
            <div className="flex items-center gap-3 text-sm">
              <span className="hidden text-stone-600 sm:inline">{load.email}</span>
              <Button variant="secondary" onClick={signOut}>
                Sign out
              </Button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-5 py-8">
        {load.status === "checking" && <p className="text-stone-500">Loading your dashboard…</p>}
        {load.status === "error" && <Notice tone="error">{load.message}</Notice>}
        {load.status === "ready" && !load.business && <CreateBusiness onCreated={setBusiness} />}
        {load.status === "ready" && load.business && (
          <BusinessDashboard business={load.business} onChange={setBusiness} />
        )}
      </main>
    </div>
  );
}

function BusinessDashboard({ business, onChange }: { business: BusinessRow; onChange: (b: BusinessRow) => void }) {
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  // Bumped when the bookings list sees a change, so the stats reload with it.
  const [bookingsVersion, setBookingsVersion] = useState(0);
  const bookingsChanged = useCallback(() => setBookingsVersion((version) => version + 1), []);
  const pagePath = `/b/${business.slug}`;

  async function togglePublished() {
    setPublishing(true);
    setPublishError(null);
    try {
      if (!business.published) {
        // A page with nothing to book only frustrates customers.
        const [services, hours] = await Promise.all([
          backend()
            .from("services")
            .select("id", { count: "exact", head: true })
            .eq("business_id", business.id)
            .eq("active", true),
          backend().from("weekly_hours").select("id", { count: "exact", head: true }).eq("business_id", business.id),
        ]);
        if (services.error || hours.error) {
          setPublishError(dataErrorMessage((services.error ?? hours.error)!));
          return;
        }
        if (!services.count || !hours.count) {
          setPublishError("Add at least one bookable service and your opening hours before you publish.");
          return;
        }
      }
      const { data, error } = await backend()
        .from("businesses")
        .update({ published: !business.published })
        .eq("id", business.id)
        .select()
        .single();
      if (error) {
        setPublishError(dataErrorMessage(error));
        return;
      }
      onChange(data);
      await refreshPublicPage(business.id);
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-sm">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${
                business.published ? "bg-teal-100 text-teal-900" : "bg-stone-200 text-stone-700"
              }`}
            >
              <span
                className={`size-1.5 rounded-full ${business.published ? "bg-teal-700" : "bg-stone-500"}`}
                aria-hidden
              />
              {business.published ? "Published" : "Not published"}
            </span>
            {business.published && (
              <a href={pagePath} target="_blank" rel="noopener" className="text-teal-800 underline-offset-2 hover:underline">
                View your booking page ↗
              </a>
            )}
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">{business.name}</h1>
        </div>
        <Button variant={business.published ? "secondary" : "primary"} onClick={togglePublished} disabled={publishing}>
          {publishing ? "Saving…" : business.published ? "Unpublish" : "Publish booking page"}
        </Button>
      </div>
      {publishError && <Notice tone="error">{publishError}</Notice>}
      {!business.published && !publishError && (
        <Notice>Add your services and opening hours below, then publish your booking page.</Notice>
      )}

      <nav aria-label="Dashboard sections" className="flex flex-wrap gap-1 text-sm">
        {SECTIONS.map((section) => (
          <a key={section.id} href={`#${section.id}`} className="rounded-lg px-3 py-1.5 text-stone-700 hover:bg-stone-200">
            {section.label}
          </a>
        ))}
      </nav>

      <BookingsList business={business} onChange={bookingsChanged} />
      <AssistantStatsSection business={business} version={bookingsVersion} />
      <CalendarFeed business={business} />
      <Kit business={business} />
      <ServicesEditor businessId={business.id} />
      <HoursEditor businessId={business.id} />
      <TimeOffEditor business={business} />
      <ProfileEditor business={business} onSaved={onChange} />
    </div>
  );
}
