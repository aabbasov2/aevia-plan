import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { AppShell } from "@/components/shell/AppShell";
import { CloudSyncProvider } from "@/components/shell/CloudSyncProvider";
import { ProfileProvider } from "@/components/shell/ProfileProvider";
import { AnalyticsConsent } from "@/components/privacy/AnalyticsConsent";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://aeviaplan.com"),
  title: { default: "Aevia Plan — AI Planner for Working Students", template: "%s — Aevia Plan" },
  description: "Aevia Plan is an AI planner and calendar for working students in Estonia and Europe. Fit study around work shifts, classes and deadlines with capacity-aware planning and calm replans.",
  applicationName: "Aevia Plan",
  keywords: ["AI planner for working students","study planner Estonia","calendar planner","schedule study around work shifts","student task planner","Aevia Plan"],
  alternates: { canonical: "/", languages: { en: "/", et: "/et", "x-default": "/" } },
  robots: { index: true, follow: true },
  openGraph: { title: "Aevia Plan — AI Planner for Working Students", description: "Fit study around work shifts, classes and deadlines. Capacity-aware planning that replans when the day changes.", url: "https://aeviaplan.com/", siteName: "Aevia Plan", type: "website", locale: "en_GB", images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Aevia Plan — AI planner for working students" }] },
  twitter: { card: "summary_large_image", title: "Aevia Plan — AI Planner for Working Students", description: "Fit study around work shifts, classes and deadlines.", images: ["/opengraph-image"] },
  verification: { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION, other: process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION ? { "msvalidate.01": process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION } : {} },
  icons: { icon: [{ url: "/favicon.png", type: "image/png", sizes: "256x256" }], shortcut: "/favicon.png" },
};
const jsonLd = { "@context": "https://schema.org", "@graph": [
 { "@type": "Organization", "@id": "https://aeviaplan.com/#organization", name: "Aevia Plan", url: "https://aeviaplan.com/", logo: "https://aeviaplan.com/favicon.png", email: "privacy@aeviaplan.com", address: { "@type": "PostalAddress", addressLocality: "Tallinn", addressCountry: "EE" } },
 { "@type": "WebSite", "@id": "https://aeviaplan.com/#website", name: "Aevia Plan", url: "https://aeviaplan.com/", inLanguage: ["en","et"], publisher: { "@id": "https://aeviaplan.com/#organization" } },
 { "@type": "SoftwareApplication", name: "Aevia Plan", applicationCategory: "ProductivityApplication", operatingSystem: "Web", url: "https://aeviaplan.com/", description: "AI planner and calendar for working students: capacity-aware scheduling around work shifts, classes and deadlines.", offers: [{ "@type": "Offer", name: "Free", price: "0", priceCurrency: "EUR" }, { "@type": "Offer", name: "Plus", price: "84", priceCurrency: "EUR", description: "Per year" }, { "@type": "Offer", name: "Student", price: "24", priceCurrency: "EUR", description: "Per semester after first semester free" }] },
]};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning className={inter.variable}>
      <body className="font-sans"><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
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
