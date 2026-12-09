import type { Metadata } from "next";

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.makesocial.io";

export const metadata: Metadata = {
  title: "MakeSocial: AI Image & Social Content Studio",
  description:
    "Turn a prompt into on-brand ads, social posts and carousels. Free AI chat studio with templates, free tools and reference-based design.",
  alternates: { canonical: "/chat" },
  openGraph: {
    title: "MakeSocial: AI Image & Social Content Studio",
    description: "Turn a prompt into on-brand ads, social posts and carousels.",
    url: `${SITE}/chat`,
    siteName: "MakeSocial",
    type: "website",
  },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", name: "MakeSocial", url: SITE },
    { "@type": "WebSite", name: "MakeSocial", url: SITE },
    ...[
      ["Templates", "/templates"],
      ["Free Tools", "/free-tools"],
      ["Inspiration", "/inspiration"],
      ["Pricing", "/billing"],
    ].map(([name, p]) => ({ "@type": "SiteNavigationElement", name, url: `${SITE}${p}` })),
  ],
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      {children}
    </>
  );
}
