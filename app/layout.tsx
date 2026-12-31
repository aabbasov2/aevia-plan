import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { AppShell } from "@/components/shell/AppShell";
import { CloudSyncProvider } from "@/components/shell/CloudSyncProvider";
import { ProfileProvider } from "@/components/shell/ProfileProvider";
import { AnalyticsConsent } from "@/components/privacy/AnalyticsConsent";
import { brandJsonLd } from "@/lib/brand-structured-data";
import { serializeJsonLd } from "@/lib/json-ld";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://aeviaplan.com"),
  title: { default: "Aevia Plan — AI Planner for Working Students", template: "%s — Aevia Plan" },
  description: "Aevia Plan turns shifts, classes and deadlines into a week that actually fits — and replans when life changes. Free to start, first student month free.",
  applicationName: "Aevia Plan",
  keywords: ["AI planner for working students","study planner Estonia","calendar planner","schedule study around work shifts","student task planner","Aevia Plan"],
  robots: { index: true, follow: true },
  openGraph: { title: "Aevia Plan — AI Planner for Working Students", description: "Fit study around work shifts, classes and deadlines. Capacity-aware planning that replans when the day changes.", url: "https://aeviaplan.com/", siteName: "Aevia Plan", type: "website", locale: "en_GB", images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Aevia Plan — AI planner for working students" }] },
  twitter: { card: "summary_large_image", title: "Aevia Plan — AI Planner for Working Students", description: "Fit study around work shifts, classes and deadlines.", images: ["/opengraph-image"] },
  verification: { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION, other: process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION ? { "msvalidate.01": process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION } : {} },
  icons: {
    icon: [
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/favicon.png", type: "image/png", sizes: "256x256" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    shortcut: "/favicon.png",
    apple: [{ url: "/apple-touch-icon.png", type: "image/png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = { themeColor: "#0b0b0d" };
const jsonLd = brandJsonLd();
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning className={inter.variable}>
      <body className="font-sans"><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />
        <a href="#main-content" className="skip-link">Skip to main content</a>
        <Providers>
          <CloudSyncProvider>
            <ProfileProvider>
              <AppShell>{children}</AppShell><AnalyticsConsent />
            </ProfileProvider>
          </CloudSyncProvider>
        </Providers>
      </body>
    </html>
  );
}
