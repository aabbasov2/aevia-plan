import Image from "next/image";
import type { FocusArtifactStyle } from "@/lib/types";

/**
 * The focus world is the overlay's scene, not a picture pasted on it
 * (Aziz screenshot, 30 Dec 2026): the old treatment sized the art as a
 * ~760px plate anchored to the bottom, so it rendered as a rectangle
 * with hard edges in a black void and the timer ring collided with its
 * top edge. Now the art covers the whole overlay (focal centre kept via
 * object-position) and charcoal gradients blend it into the ground at
 * the top (header/clock stay legible) and bottom (controls sit on
 * charcoal, never on a plate edge).
 */
export function FocusLandscape({ style }: { style: FocusArtifactStyle }) {
  return <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
    <Image
      src={`/focus-world-v3/${style}.webp`}
      alt=""
      width={1600}
      height={1000}
      unoptimized
      priority
      className="absolute inset-0 h-full w-full object-cover object-[50%_55%] opacity-[.55]"
    />
    <div className="absolute inset-x-0 top-0 h-[38%] bg-gradient-to-b from-[#0b0b0d]/95 via-[#0b0b0d]/45 to-transparent" />
    <div className="absolute inset-x-0 bottom-0 h-[48%] bg-gradient-to-t from-[#0b0b0d] via-[#0b0b0d]/55 to-transparent" />
  </div>;
}
