import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";

export function ComingSoon() {
  return (
    <main id="main-content" tabIndex={-1} className="flex min-h-screen items-center justify-center px-6">
      <div className="max-w-md text-center fade-in">
        <div className="flex justify-center"><AeviaWordmark size="xl" stacked /></div>
        <h1 className="display mt-3 text-fg">Coming soon.</h1>
        <p className="mt-3 text-[15px] leading-6 text-fg-muted">
          The MVP is focused on Today, Tasks, Calendar, Thoughts and Aevia AI.
        </p>
        <Link href="/today" className="btn btn-gold mt-7">
          <ArrowLeft size={14} /> Back to Today
        </Link>
      </div>
    </main>
  );
}
