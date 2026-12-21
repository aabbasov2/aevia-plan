import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/privacy", "/terms"],
      disallow: ["/api/", "/today", "/tasks", "/calendar", "/thoughts", "/aevia", "/settings/", "/pitch"],
    },
    sitemap: "https://aeviaplan.com/sitemap.xml",
  };
}
