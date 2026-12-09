import type { MetadataRoute } from "next";

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.makesocial.io";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/", "/admin", "/settings", "/dashboard", "/projects", "/jobs", "/brain", "/calendar"] }],
    sitemap: `${SITE}/sitemap.xml`,
  };
}
