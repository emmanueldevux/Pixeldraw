import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pricing and Plans | MakeSocial",
  description: "Simple MakeSocial pricing. Start free and upgrade when you need more generations.",
  alternates: { canonical: "/billing" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
