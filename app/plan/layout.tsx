import type { Metadata } from "next";

// Auth-gated app surface (APP_ROUTES): never indexable, even if a crawler
// somehow receives a 200 instead of the sign-in redirect.
export const metadata: Metadata = {
  title: "Plan",
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
