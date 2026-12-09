import "server-only";

// The site's own origin, for absolute links in JSON-LD and metadata.
// Production and custom environments get AMPLIFY_APP_URL from Amplify; preview
// deployments don't, so preview sets SITE_URL:
//   aws amplifygen3 var set SITE_URL https://<preview host> -e preview
export function siteUrl(): string | null {
  const url =
    process.env.AMPLIFY_APP_URL ??
    process.env.SITE_URL ??
    (process.env.NODE_ENV === "development" ? `http://localhost:${process.env.PORT ?? 3000}` : null);
  return url ? url.replace(/\/+$/, "") : null;
}
