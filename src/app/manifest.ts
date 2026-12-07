import type { MetadataRoute } from "next";

/* PWA manifest (Task 55): the 192/512 maskable icons rasterized from the
   approved mark by scripts/render-og.ts. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "StockSense",
    short_name: "StockSense",
    description:
      "Informational comparison and non-broadcast simulation for tokenized stocks.",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#009966",
    icons: [
      {
        src: "/pwa-icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/pwa-icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
