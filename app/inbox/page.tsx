import Link from "next/link";

export default function InboxPage() {
  return (
    <main className="mx-auto max-w-[800px] px-4 py-8 sm:px-6 sm:py-12">
      <p className="wordmark text-[11px] text-fg-muted">INBOX</p>
      <h1 className="display mt-3 text-fg">Capture first. Sort later.</h1>
      <p className="mt-3 max-w-xl text-[14px] leading-6 text-fg-muted">
        Quick capture lives in Thoughts today. Items brought in from connected
        services will land here as they arrive.
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Link href="/thoughts" className="btn btn-gold">Open Thoughts</Link>
        <Link href="/today" className="btn">Back to Today</Link>
      </div>
    </main>
  );
}
