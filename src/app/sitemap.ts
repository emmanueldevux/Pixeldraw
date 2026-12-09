import type { MetadataRoute } from "next";

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.makesocial.io";

export default function sitemap(): MetadataRoute.Sitemap {
  const pages: [string, number][] = [
    ["/chat", 1],
    ["/templates", 0.8],
    ["/free-tools", 0.8],
    ["/inspiration", 0.7],
    ["/billing", 0.7],
    ["/signup", 0.5],
    ["/login", 0.3],
  ];
  return pages.map(([p, priority]) => ({ url: `${SITE}${p}`, lastModified: new Date(), priority }));
}
