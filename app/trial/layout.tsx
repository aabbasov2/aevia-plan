import type { Metadata } from "next";
export const metadata: Metadata = { title: "14-Day Free Trial", description: "Try Aevia Plan free for 14 days. No card required. See your shifts, classes and deadlines become a week that fits.", alternates: { canonical: "/trial" }, openGraph: { title: "14-Day Free Trial", description: "See Aevia place study around your shift in real capacity. No account.", url: "https://aeviaplan.com/trial" } };
export default function TrialLayout({ children }: { children: React.ReactNode }) { return children; }
