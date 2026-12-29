"use client";

import Link from "next/link";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main-content" tabIndex={-1} className="flex min-h-screen items-center justify-center px-5 py-12">
      <section className="card w-full max-w-md p-8 text-center">
        <div className="flex justify-center"><AeviaWordmark size="md" /></div>
        <h1 className="mt-8 text-[28px] font-medium text-fg">Something interrupted the plan.</h1>
        <p className="mt-3 text-[14px] leading-6 text-fg-muted">Your saved plan should still be in your account. Try loading this page again.</p>
        <div className="mt-7 flex justify-center gap-2">
          <Link href="/today" className="btn">Open Today</Link>
          <button type="button" className="btn btn-gold" onClick={reset}>Try again</button>
        </div>
      </section>
    </main>
  );
}
