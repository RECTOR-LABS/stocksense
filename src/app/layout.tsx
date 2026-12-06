import type { Metadata } from "next";
import { Bricolage_Grotesque, Inter } from "next/font/google";

import { AppShell } from "@/components/shell/app-shell";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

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
  title: {
    default: "StockSense",
    template: "%s · StockSense",
  },
  description:
    "Informational comparison and non-broadcast simulation for tokenized stocks.",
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
