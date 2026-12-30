import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Aevia Plan",
    short_name: "Aevia",
    description: "You know the what. Aevia finds the when.",
    start_url: "/today",
    display: "standalone",
    background_color: "#0b0b0d",
    theme_color: "#0b0b0d",
    // Icons rasterised from the vector source (public/favicon.svg) —
    // 192 + 512 are the sizes install prompts require; the 256 PNG is
    // the pre-existing favicon asset.
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/favicon.png", sizes: "256x256", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
