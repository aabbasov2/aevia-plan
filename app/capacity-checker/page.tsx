import type { Metadata } from "next"; import { MarketingShell } from "@/components/marketing/MarketingShell"; import { CapacityChecker } from "./CapacityChecker";
export const metadata: Metadata = { title: "Free Work and Study Capacity Checker", description: "Free calculator: can your week fit work shifts, classes, study, sleep and life? Check capacity in hours before you plan assignments around work.", alternates:{canonical:"/capacity-checker"} };
export default function Page(){return <MarketingShell><section className="mx-auto max-w-6xl px-5 pb-20 pt-10 sm:px-8"><p className="text-[14px] font-medium text-gold">Free tool, no signup</p>
<h1 className="mt-5 max-w-3xl text-[42px] font-medium leading-[1.05] text-fg sm:text-[56px]">Can your week actually fit?</h1>
<p className="mt-6 max-w-2xl text-[17px] leading-8 text-fg-muted">Set your real days: wake and sleep, shift and class times, commute and meals. Aevia places your assignment day by day and shows exactly what fits, what overflows, and by when.</p>
<CapacityChecker/></section></MarketingShell>}
