import Link from "next/link";
import type { ReactNode } from "react";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto min-h-screen max-w-3xl px-5 py-8 sm:px-8 sm:py-12">
      <header className="flex items-center justify-between gap-4">
        <Link href="/" aria-label="Aevia home"><AeviaWordmark size="md" /></Link>
        <Link href="/signup" className="btn btn-gold">Create account</Link>
      </header>
      <article className="card mt-10 p-6 sm:p-10">
        <p className="wordmark text-[10px] text-fg-muted">AEVIA · LEGAL</p>
        <h1 className="mt-3 text-[34px] font-medium tracking-[-0.03em] text-fg">{title}</h1>
        <p className="mt-2 text-[12px] text-fg-subtle">Last updated {updated}</p>
        <div className="legal-copy mt-8 space-y-7 text-[14px] leading-7 text-fg-muted">{children}</div>
      </article>
      <footer className="flex flex-wrap gap-5 px-1 py-7 text-[12px] text-fg-subtle">
        <Link href="/" className="hover:text-fg">Home</Link>
        <Link href="/privacy" className="hover:text-fg">Privacy</Link>
        <Link href="/terms" className="hover:text-fg">Terms</Link>
        <Link href="/accessibility" className="hover:text-fg">Accessibility</Link>
        <Link href="/pricing" className="hover:text-fg">Pricing</Link>
        <Link href="/signin" className="hover:text-fg">Sign in</Link>
      </footer>
    </main>
  );
}

export function LegalSection({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return <section id={id} className="scroll-mt-8"><h2 className="text-[17px] font-medium text-fg">{title}</h2><div className="mt-2 space-y-3">{children}</div></section>;
}
