import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "AI Social Media Templates | MakeSocial",
  description: "Browse ready-made social media templates and remix them with AI in seconds.",
  alternates: { canonical: "/templates" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
