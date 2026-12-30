import Link from "next/link";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";

export default function NotFound() {
  return (
    <main id="main-content" tabIndex={-1} className="flex min-h-screen items-center justify-center px-5 py-12">
      <section className="card w-full max-w-md p-8 text-center">
        <div className="flex justify-center"><AeviaWordmark size="md" /></div>
        <p className="mt-8 text-[12px] font-medium tracking-[0.18em] text-fg-subtle">404 — PAGE NOT FOUND</p>
        <h1 className="mt-3 text-[28px] font-medium text-fg">That page isn’t in the plan.</h1>
        <p className="mt-3 text-[14px] leading-6 text-fg-muted">The link may be old, or the page may have moved.</p>
        <div className="mt-7 flex justify-center gap-2">
          <Link href="/" className="btn">Home</Link>
          <Link href="/pricing" className="btn">Pricing</Link>
          <Link href="/trial" className="btn btn-gold">Test how it works</Link>
        </div>
      </section>
    </main>
  );
}
