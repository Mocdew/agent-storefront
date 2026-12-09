"use client";

import { useEffect, useState, type FormEvent } from "react";
import { backend, refreshPublicPage, type ServiceRow } from "@/lib/backend-browser";
import { formatDuration, formatPrice } from "@/lib/text";
import { Button, dataErrorMessage, Field, INPUT, Notice, orNull, SaveMessage, Section, type SaveState } from "./ui";

interface Draft {
  name: string;
  durationMin: string;
  price: string;
  currency: string;
  description: string;
  active: boolean;
}

const EMPTY: Draft = { name: "", durationMin: "30", price: "", currency: "USD", description: "", active: true };

function toDraft(service: ServiceRow): Draft {
  return {
    name: service.name,
    durationMin: String(service.duration_min),
    price: service.price_cents == null ? "" : (service.price_cents / 100).toFixed(2),
    currency: service.currency,
    description: service.description ?? "",
    active: service.active,
  };
}

/** Checks a draft and turns it into column values, or returns a message. */
function toColumns(draft: Draft) {
  const duration = Number(draft.durationMin);
  if (!Number.isInteger(duration) || duration < 5 || duration > 480) {
    return { error: "Length must be a whole number of minutes from 5 to 480." } as const;
  }
  let priceCents: number | null = null;
  if (draft.price.trim()) {
    const price = Number(draft.price.replace(/[^\d.]/g, ""));
    if (!Number.isFinite(price) || price < 0) return { error: "Enter the price as a number, like 25 or 25.50." } as const;
    priceCents = Math.round(price * 100);
  }
  const currency = draft.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return { error: "Currency is a three-letter code, like USD or EUR." } as const;
  return {
    columns: {
      name: draft.name.trim(),
      duration_min: duration,
      price_cents: priceCents,
      currency,
      description: orNull(draft.description),
      active: draft.active,
    },
  } as const;
}

export function ServicesEditor({ businessId }: { businessId: string }) {
  const [services, setServices] = useState<ServiceRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | "new" | null>(null);

  useEffect(() => {
    let active = true;
    backend()
      .from("services")
      .select("*")
      .eq("business_id", businessId)
      .order("sort_order")
      .order("name")
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setLoadError(dataErrorMessage(error));
        else setServices(data);
      });
    return () => {
      active = false;
    };
  }, [businessId]);

  function saved(service: ServiceRow) {
    setServices((list) => {
      const rest = (list ?? []).filter((item) => item.id !== service.id);
      return [...rest, service].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    });
    setEditing(null);
    void refreshPublicPage(businessId);
  }

  function deleted(id: string) {
    setServices((list) => (list ?? []).filter((item) => item.id !== id));
    setEditing(null);
    void refreshPublicPage(businessId);
  }

  return (
    <Section
      id="services"
      title="Services"
      description="What customers can book, how long each takes and what it costs."
      actions={
        editing !== "new" && services ? (
          <Button variant="secondary" onClick={() => setEditing("new")}>
            Add a service
          </Button>
        ) : null
      }
    >
      {loadError && <Notice tone="error">{loadError}</Notice>}
      {!services && !loadError && <p className="text-sm text-stone-500">Loading services…</p>}
      {services && services.length === 0 && editing !== "new" && (
        <p className="text-sm text-stone-600">No services yet. Add the first one customers can book.</p>
      )}
      {services && services.length > 0 && (
        <ul className="divide-y divide-stone-200">
          {services.map((service) =>
            editing === service.id ? (
              <li key={service.id} className="py-4">
                <ServiceForm
                  businessId={businessId}
                  service={service}
                  onSaved={saved}
                  onDeleted={deleted}
                  onCancel={() => setEditing(null)}
                />
              </li>
            ) : (
              <li key={service.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className={`font-medium ${service.active ? "" : "text-stone-500"}`}>
                    {service.name}
                    {!service.active && (
                      <span className="ml-2 rounded-full bg-stone-200 px-2 py-0.5 text-xs font-normal text-stone-700">
                        Hidden
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-stone-600 tabular-nums">
                    {formatDuration(service.duration_min)}
                    {service.price_cents != null && <> · {formatPrice(service.price_cents, service.currency)}</>}
                  </p>
                </div>
                <Button variant="quiet" onClick={() => setEditing(service.id)} aria-label={`Edit ${service.name}`}>
                  Edit
                </Button>
              </li>
            ),
          )}
        </ul>
      )}
      {editing === "new" && (
        <div className={services && services.length > 0 ? "mt-4 border-t border-stone-200 pt-4" : ""}>
          <ServiceForm businessId={businessId} onSaved={saved} onCancel={() => setEditing(null)} />
        </div>
      )}
    </Section>
  );
}

function ServiceForm(props: {
  businessId: string;
  service?: ServiceRow;
  onSaved: (service: ServiceRow) => void;
  onDeleted?: (id: string) => void;
  onCancel: () => void;
}) {
  const { service } = props;
  const [draft, setDraft] = useState<Draft>(service ? toDraft(service) : EMPTY);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const checked = toColumns(draft);
    if ("error" in checked) {
      setState({ kind: "error", message: checked.error ?? "" });
      return;
    }
    setState({ kind: "saving" });
    const query = service
      ? backend().from("services").update(checked.columns).eq("id", service.id).select().single()
      : backend()
          .from("services")
          .insert({ ...checked.columns, business_id: props.businessId })
          .select()
          .single();
    const { data, error } = await query;
    if (error) {
      setState({ kind: "error", message: dataErrorMessage(error) });
      return;
    }
    props.onSaved(data);
  }

  async function remove() {
    if (!service || !window.confirm(`Delete “${service.name}”? This can't be undone.`)) return;
    setState({ kind: "saving" });
    const { data, error } = await backend().from("services").delete().eq("id", service.id).select();
    if (error || !data?.length) {
      setState({
        kind: "error",
        message: error
          ? dataErrorMessage(
              error,
              "This service has bookings, so it can't be deleted. Untick “Customers can book this” to hide it instead.",
            )
          : "The service wasn't deleted. Reload the page and try again.",
      });
      return;
    }
    props.onDeleted?.(service.id);
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem_8rem_6rem]">
        <Field label="Name">
          <input
            required
            maxLength={100}
            value={draft.name}
            onChange={(event) => set({ name: event.target.value })}
            className={INPUT}
            autoFocus
          />
        </Field>
        <Field label="Length (min)">
          <input
            required
            type="number"
            min={5}
            max={480}
            step={5}
            value={draft.durationMin}
            onChange={(event) => set({ durationMin: event.target.value })}
            className={INPUT}
          />
        </Field>
        <Field label="Price">
          <input
            inputMode="decimal"
            placeholder="Optional"
            value={draft.price}
            onChange={(event) => set({ price: event.target.value })}
            className={INPUT}
          />
        </Field>
        <Field label="Currency">
          <input
            required
            maxLength={3}
            value={draft.currency}
            onChange={(event) => set({ currency: event.target.value.toUpperCase() })}
            className={`${INPUT} uppercase`}
          />
        </Field>
      </div>
      <Field label="Description (optional)">
        <textarea
          rows={2}
          maxLength={500}
          value={draft.description}
          onChange={(event) => set({ description: event.target.value })}
          className={INPUT}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={draft.active}
          onChange={(event) => set({ active: event.target.checked })}
          className="size-4 accent-teal-800"
        />
        Customers can book this
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={state.kind === "saving" || !draft.name.trim()}>
          {state.kind === "saving" ? "Saving…" : service ? "Save service" : "Add service"}
        </Button>
        <Button variant="secondary" onClick={props.onCancel}>
          Cancel
        </Button>
        {service && (
          <Button variant="danger" onClick={remove} disabled={state.kind === "saving"} className="sm:ml-auto">
            Delete
          </Button>
        )}
        <SaveMessage state={state} />
      </div>
    </form>
  );
}
