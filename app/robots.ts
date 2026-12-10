import type { MetadataRoute } from "next";

// /robots.txt: crawlers may read the public pages (home, booking pages, /demo,
// /llms.txt) and stay out of owner pages, private links and the APIs. Manage
// and calendar links carry secret tokens; they are never linked publicly, and
// this keeps a leaked one out of crawls too. No sitemap: /llms.txt lists the
// published businesses, and building a sitemap would wake the database.

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/dashboard", "/login", "/manage/", "/calendar/", "/api/"],
    },
  };
}
