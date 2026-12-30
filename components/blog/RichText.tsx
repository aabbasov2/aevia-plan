import Link from "next/link";
import type { ReactNode } from "react";

// Renders the light inline markup used by lib/blog-posts.ts:
// **bold**, *italic*, [label](/internal-path). Anything else is plain text.
const MARKUP = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)]+)\)|\*([^*]+)\*/g;

export function RichText({ text, linkClassName }: { text: string; linkClassName?: string }) {
  const nodes: ReactNode[] = [];
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;
  MARKUP.lastIndex = 0;
  while ((m = MARKUP.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[1] !== undefined) nodes.push(<strong key={key++}>{m[1]}</strong>);
    else if (m[2] !== undefined)
      nodes.push(
        <Link key={key++} href={m[3]} className={linkClassName}>
          {m[2]}
        </Link>,
      );
    else nodes.push(<em key={key++}>{m[4]}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return <>{nodes}</>;
}
