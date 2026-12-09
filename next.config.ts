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
