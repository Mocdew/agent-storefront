import { createHash } from "node:crypto";
import { slotPickerView } from "./slot-picker-view";

// The slot picker as an MCP App (the io.modelcontextprotocol/ui extension):
// one self-contained HTML page that hosts such as Claude fetch with
// resources/read and render in a sandboxed iframe next to a check_availability
// or book_appointment result. Hosts without MCP Apps ignore it and show the
// tools' text and structured results, which don't change.
//
// The page loads nothing: no third-party scripts, fonts, images or network
// calls, and it holds no secrets. It talks only to the host, by postMessage.
// Two content security policies hold it to that: the host's own, built from
// the empty domain lists in SLOT_PICKER_UI below, and the page's, a meta tag
// that lets in only this page's own script and stylesheet, by hash.

export const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app";
/** The MCP Apps extension's id, advertised under the server's capabilities.extensions. */
export const MCP_APPS_EXTENSION = "io.modelcontextprotocol/ui";

/** The tools whose results the slot picker shows. */
export const SLOT_PICKER_TOOLS: readonly string[] = ["check_availability", "book_appointment"];

/** _meta.ui for the resource: no outside domains at all, and a border around it. */
export const SLOT_PICKER_UI = {
  csp: { connectDomains: [] as string[], resourceDomains: [] as string[] },
  prefersBorder: true,
};

/** _meta for a tool shown with the slot picker (the older flat key too, for hosts from before the nested one). */
export function slotPickerToolMeta(): Record<string, unknown> {
  return { ui: { resourceUri: SLOT_PICKER_URI }, "ui/resourceUri": SLOT_PICKER_URI };
}

// Host theme variables (MCP Apps' standard names) come first; the fallbacks
// are Agent Storefront's own stone palette, light and dark.
const STYLE = `
:root {
  color-scheme: light;
  --as-bg: var(--color-background-primary, #ffffff);
  --as-surface: var(--color-background-secondary, #f5f5f4);
  --as-text: var(--color-text-primary, #1c1917);
  --as-muted: var(--color-text-secondary, #57534e);
  --as-border: var(--color-border-primary, #d6d3d1);
  --as-strong-bg: var(--color-background-inverse, #1c1917);
  --as-strong-text: var(--color-text-inverse, #fafaf9);
  --as-ring: var(--color-ring-primary, #1c1917);
  --as-ok: var(--color-text-success, #047857);
  --as-notice-bg: var(--color-background-warning, #fef3c7);
  --as-notice-text: var(--color-text-warning, #78350f);
  --as-font: var(--font-sans, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  --as-mono: var(--font-mono, ui-monospace, "SF Mono", Menlo, Consolas, monospace);
  --as-radius: var(--border-radius-md, 8px);
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --as-bg: var(--color-background-primary, #1c1917);
  --as-surface: var(--color-background-secondary, #292524);
  --as-text: var(--color-text-primary, #f5f5f4);
  --as-muted: var(--color-text-secondary, #a8a29e);
  --as-border: var(--color-border-primary, #44403c);
  --as-strong-bg: var(--color-background-inverse, #f5f5f4);
  --as-strong-text: var(--color-text-inverse, #1c1917);
  --as-ring: var(--color-ring-primary, #f5f5f4);
  --as-ok: var(--color-text-success, #6ee7b7);
  --as-notice-bg: var(--color-background-warning, #422006);
  --as-notice-text: var(--color-text-warning, #fde68a);
}
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; }
body {
  background: var(--as-bg);
  color: var(--as-text);
  font: 14px/1.45 var(--as-font);
  -webkit-font-smoothing: antialiased;
}
#app { padding: 16px; }
h1, h2, p, dl, dd { margin: 0; }
h1 { font-size: 16px; font-weight: 600; line-height: 1.3; margin-top: 2px; }
h2 { font-size: 13px; font-weight: 600; margin-bottom: 6px; }
.stack > * + * { margin-top: 14px; }
.form > * + * { margin-top: 10px; }
.eyebrow { color: var(--as-muted); font-size: 12px; font-weight: 600; }
.eyebrow.ok { color: var(--as-ok); }
.muted { color: var(--as-muted); }
.small { font-size: 12.5px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 6px; }
button { font: inherit; color: inherit; cursor: pointer; }
button:disabled { cursor: default; opacity: 0.6; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--as-ring); outline-offset: 2px; }
.slot {
  padding: 8px 6px;
  border: 1px solid var(--as-border);
  border-radius: var(--as-radius);
  background: var(--as-surface);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.slot:hover { border-color: var(--as-text); }
.slot[aria-pressed="true"] { background: var(--as-strong-bg); border-color: var(--as-strong-bg); color: var(--as-strong-text); }
.next { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.next .slot { padding: 8px 12px; }
.link {
  padding: 2px 0;
  border: 0;
  background: none;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.notice { padding: 8px 10px; border-radius: var(--as-radius); background: var(--as-notice-bg); color: var(--as-notice-text); }
.summary { display: grid; grid-template-columns: max-content 1fr; gap: 4px 14px; }
.summary dt { color: var(--as-muted); }
.summary dd { font-weight: 500; }
.field { display: grid; gap: 4px; }
label { font-size: 13px; font-weight: 500; }
input {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--as-border);
  border-radius: var(--as-radius);
  background: var(--as-bg);
  color: var(--as-text);
  font: inherit;
}
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.primary, .secondary { padding: 9px 14px; border-radius: var(--as-radius); }
.primary { border: 1px solid var(--as-strong-bg); background: var(--as-strong-bg); color: var(--as-strong-text); font-weight: 600; }
.secondary { border: 1px solid var(--as-border); background: transparent; font-weight: 500; }
.code { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border: 1px dashed var(--as-border); border-radius: var(--as-radius); }
.code strong { font: 600 18px/1.2 var(--as-mono); letter-spacing: 0.08em; }
.url { word-break: break-all; }
@media (prefers-reduced-motion: no-preference) {
  .slot, .primary, .secondary { transition: background-color 0.12s, border-color 0.12s, color 0.12s; }
}
`;

// The view runs as soon as it's parsed; it reaches the host through window.parent.
const SCRIPT = `(${slotPickerView.toString()})(window, window.parent);`;

function sha256(text: string): string {
  return `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;
}

/** The page's own policy: nothing loads, connects or submits; only its own script and stylesheet run. */
export const SLOT_PICKER_CSP = [
  "default-src 'none'",
  `script-src ${sha256(SCRIPT)}`,
  `style-src ${sha256(STYLE)}`,
  "img-src 'none'",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

export const SLOT_PICKER_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${SLOT_PICKER_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pick a time</title>
<style>${STYLE}</style>
</head>
<body>
<main id="app"></main>
<script>${SCRIPT}</script>
</body>
</html>
`;

/** The script by itself, for tests that run it in a simulated host. */
export const SLOT_PICKER_SCRIPT = SCRIPT;

// Hosts may keep a ui:// page as long as they like, so its address carries a
// hash of the page: a changed page gets a new address, and the tools point to
// it. Every address of this shape serves the current page, so an old one a
// host still holds keeps working.
export const SLOT_PICKER_URI_TEMPLATE = "ui://agent-storefront/slot-picker-{version}.html";
export const SLOT_PICKER_URI = SLOT_PICKER_URI_TEMPLATE.replace(
  "{version}",
  createHash("sha256").update(SLOT_PICKER_HTML, "utf8").digest("hex").slice(0, 12),
);
