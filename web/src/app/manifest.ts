import type { MetadataRoute } from "next";

// Lets phones install Evok to the home screen and open it full screen, like a native app (D41).
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Evok",
    short_name: "Evok",
    description: "AI-ranked email triage for Gmail",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    categories: ["productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
