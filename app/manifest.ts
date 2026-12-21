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
    icons: [{ src: "/favicon.png", sizes: "256x256", type: "image/png" }],
  };
}
