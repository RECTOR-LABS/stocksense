import type { Metadata } from "next";
import { Bricolage_Grotesque, Inter } from "next/font/google";

import { AppShell } from "@/components/shell/app-shell";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

/* Absolute metadata URLs build from the production domain (VERCEL_PROJECT_PRODUCTION_URL,
   system-provided and validated in src/lib/config/env.ts). */
const productionUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL;
const metadataBase = productionUrl
  ? new URL(`https://${productionUrl}`)
  : new URL("http://localhost:3000");

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const display = Bricolage_Grotesque({
  variable: "--font-display",
  subsets: ["latin"],
});

/* App chrome metadata; literal until the copy-deck task absorbs it. */
export const metadata: Metadata = {
  metadataBase,
  title: {
    default: "StockSense",
    template: "%s · StockSense",
  },
  description:
    "Informational comparison and non-broadcast simulation for tokenized stocks.",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icon.svg", sizes: "32x32", type: "image/svg+xml" },
    ],
    apple: "/apple-touch-icon.png",
  },
  openGraph: {
    title: "StockSense",
    description:
      "Informational comparison and non-broadcast simulation for tokenized stocks.",
    images: [{ url: "/brand/og-image.png", width: 1200, height: 630 }],
  },
  manifest: "/manifest.webmanifest",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${inter.variable} ${display.variable} antialiased`}>
        <AppShell>{children}</AppShell>
        <Toaster position="bottom-center" />
      </body>
    </html>
  );
}
