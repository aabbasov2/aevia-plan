import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin-gate-server";

export const metadata: Metadata = {
  title: "Pitch",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

// Item 20: /pitch was readable by any free account and carries stale
// claims. Same fail-closed admin gate as /admin/analytics — non-admins
// (signed in or not) get a plain 404. Requires ADMIN_USER_IDS or
// ADMIN_EMAILS to include Aziz, or nobody can open it.
export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireAdmin("pitch");
  return children;
}
