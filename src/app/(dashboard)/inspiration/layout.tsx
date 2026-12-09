import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Design Inspiration Gallery | MakeSocial",
  description: "Discover and remix AI-made social graphics, ads and carousels.",
  alternates: { canonical: "/inspiration" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
