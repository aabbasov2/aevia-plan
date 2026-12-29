import type { Metadata } from "next";
export const metadata: Metadata = { title: "Free Trial — Test How Aevia Works", description: "No account needed: give Aevia one real task and your shift end, see a realistic trial plan with flexible lunch and real capacity.", alternates: { canonical: "/trial" }, openGraph: { title: "Free Trial — Test How Aevia Works", description: "See Aevia place study around your shift in real capacity. No account.", url: "https://aeviaplan.com/trial" } };
export default function TrialLayout({ children }: { children: React.ReactNode }) { return children; }
