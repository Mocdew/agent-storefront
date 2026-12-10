import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The owner dashboard's browser client needs the backend's URL and
  // publishable key. `local run` and every Amplify deployment set both for the
  // build; neither is a secret (the key only grants anon or the signed-in
  // user's role). Nothing that bypasses row level security goes here.
  env: {
    AMPLIFY_BACKEND_URL: process.env.AMPLIFY_BACKEND_URL,
    AMPLIFY_BACKEND_PUBLISHABLE_KEY: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY,
  },
  // Security headers for every response (Amplify Gen 3 sets none itself).
  // The CSP only limits framing, <base>, plugins and form targets: the app's
  // scripts and styles aren't restricted, since Next.js inlines its own.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
