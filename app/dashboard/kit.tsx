"use client";

import { useMemo, useState } from "react";
import type { BusinessRow } from "@/lib/backend-browser";
import { businessMcpPath } from "@/lib/mcp/scope";
import { PRODUCT_NAME } from "@/lib/product";
import { qrShape, qrSvg } from "@/lib/qr";
import { Button, Notice, Section, useOrigin } from "./ui";

// "Add to your assistant" kit (PLAN.md section 3): the booking page link, the
// business's own connector URL for customers' AI assistants (an assistant
// connected to it books only this business), and a QR code and printable sign
// for the shop window. The QR code opens the booking page, not the connector:
// a phone camera can do nothing with an MCP address, and the page shows the
// connector link too. Everything here is public; the private calendar link
// has its own section.

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <input
        readOnly
        value={value}
        aria-label={label}
        onFocus={(event) => event.currentTarget.select()}
        className="w-full min-w-0 rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 font-mono text-xs text-stone-700"
      />
      <Button
        variant="secondary"
        className="shrink-0"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
          } catch {
            setCopied(false);
          }
        }}
      >
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

export function Kit({ business }: { business: BusinessRow }) {
  const origin = useOrigin();
  const pageUrl = origin ? `${origin}/b/${business.slug}` : "";
  const connectorUrl = origin ? `${origin}${businessMcpPath(business.slug)}` : "";
  const qr = useMemo(() => (pageUrl ? qrShape(pageUrl) : null), [pageUrl]);

  function downloadQr() {
    const blob = new Blob([qrSvg(pageUrl, { title: `${business.name}: book online` })], { type: "image/svg+xml" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${business.slug}-qr.svg`;
    link.click();
    // Later, not at once: Safari and Firefox can cancel a download whose URL is revoked straight after the click.
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  }

  return (
    <Section
      id="kit"
      title="Your kit"
      description="Links and a sign that let customers, and their AI assistants, book with you."
    >
      {!business.published ? (
        <Notice>Publish your booking page first: everything here points to it.</Notice>
      ) : (
        <div className="space-y-8">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Your booking page</h3>
            <p className="text-sm text-stone-600">Put it in your Instagram bio, Google profile and messages.</p>
            {pageUrl && <CopyField label="Your booking page link" value={pageUrl} />}
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Your connector for AI assistants</h3>
            <p className="text-sm text-stone-600">
              Customers who use Claude, or another assistant that takes MCP connectors, add this link once (in Claude:
              Customize, Connectors, Add custom connector, with no sign-in). It books only {business.name}, so they can
              just ask: “Book me an appointment at {business.name}.” Your booking page shows the same steps, and the QR
              code below opens it.
            </p>
            <p className="text-sm text-stone-600">
              Assistants that have {PRODUCT_NAME}’s connector for every business find you there too.
            </p>
            {connectorUrl && <CopyField label="Connector link for AI assistants" value={connectorUrl} />}
          </div>

          <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
            {qr && (
              <svg
                viewBox={`0 0 ${qr.size} ${qr.size}`}
                className="w-32 shrink-0 rounded-lg border border-stone-200"
                shapeRendering="crispEdges"
                role="img"
                aria-label="QR code for your booking page"
              >
                <rect width={qr.size} height={qr.size} fill="#fff" />
                <path d={qr.path} fill="#000" />
              </svg>
            )}
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Shop-window sign</h3>
              <p className="text-sm text-stone-600">
                A QR code to your booking page, and what to ask an AI assistant. Print it for your window or the till.
              </p>
              <div className="flex flex-wrap gap-2">
                <a
                  href={`/b/${business.slug}/sign`}
                  target="_blank"
                  rel="noopener"
                  className="rounded-lg bg-teal-800 px-3.5 py-2 text-sm font-medium text-white hover:bg-teal-900"
                >
                  Open the sign to print ↗
                </a>
                <Button variant="secondary" onClick={downloadQr} disabled={!pageUrl}>
                  Download QR code (SVG)
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </Section>
  );
}
