import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Free AI Tools | MakeSocial",
  description: "Free AI tools for creators and brands: voice, images and more. No credit card needed.",
  alternates: { canonical: "/free-tools" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
