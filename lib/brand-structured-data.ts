// Brand entity signals for search (Organization / WebSite / SoftwareApplication).
// sameAs: only profiles Aevia actually owns and controls belong here.
// @aeviaplan on Instagram is the brand account (Maya posts there, 2026-12-29);
// generic "Aevia" handles belong to unrelated products — never list those.
// Add further claimed profile URLs here and they flow into Organization + WebSite.
export const BRAND_SAME_AS: string[] = ["https://www.instagram.com/aeviaplan/"];

export const INDEXNOW_KEY = "eb762f464b6a4b3d80761289f0e46838";
export const INDEXNOW_KEY_PATH = `/${INDEXNOW_KEY}.txt`;

const logo = {
  "@type": "ImageObject",
  "@id": "https://aeviaplan.com/#logo",
  url: "https://aeviaplan.com/favicon.png",
  contentUrl: "https://aeviaplan.com/favicon.png",
  width: 256,
  height: 256,
  caption: "Aevia Plan logo",
};

export function brandJsonLd() {
  const sameAs = BRAND_SAME_AS.length ? { sameAs: [...BRAND_SAME_AS] } : {};
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": "https://aeviaplan.com/#organization",
        name: "Aevia Plan",
        alternateName: ["Aevia", "ΛEVIΛ", "aeviaplan.com"],
        url: "https://aeviaplan.com/",
        logo,
        image: { "@id": "https://aeviaplan.com/#logo" },
        description:
          "Aevia Plan is an AI planner and calendar for working students: capacity-aware scheduling around work shifts, classes and deadlines, with honest replanning when the day changes.",
        email: "hello@aeviaplan.com",
        contactPoint: [
          { "@type": "ContactPoint", contactType: "customer support", email: "hello@aeviaplan.com", availableLanguage: ["en"] },
          { "@type": "ContactPoint", contactType: "privacy", email: "privacy@aeviaplan.com", availableLanguage: ["en"] },
        ],
        address: { "@type": "PostalAddress", addressLocality: "Tallinn", addressCountry: "EE" },
        founder: { "@type": "Person", "@id": "https://aeviaplan.com/#founder", name: "Aziz Abbasov" },
        ...sameAs,
      },
      {
        "@type": "WebSite",
        "@id": "https://aeviaplan.com/#website",
        name: "Aevia Plan",
        alternateName: ["Aevia", "ΛEVIΛ"],
        url: "https://aeviaplan.com/",
        description: "AI planner for working students — fit study around work shifts, classes and deadlines.",
        inLanguage: ["en"],
        publisher: { "@id": "https://aeviaplan.com/#organization" },
        ...sameAs,
      },
      {
        "@type": ["SoftwareApplication", "WebApplication"],
        "@id": "https://aeviaplan.com/#app",
        name: "Aevia Plan",
        alternateName: "Aevia",
        applicationCategory: "ProductivityApplication",
        operatingSystem: "Web",
        featureList: [
          "Capacity-aware study planning around work shifts, classes and deadlines",
          "Honest capacity verdict when a week does not fit",
          "Replanning when a work rota changes",
          "Work rota import from a screenshot or ICS file",
          "Google Calendar sync",
        ],
        url: "https://aeviaplan.com/",
        description:
          "AI planner and calendar for working students: capacity-aware scheduling around work shifts, classes and deadlines.",
        publisher: { "@id": "https://aeviaplan.com/#organization" },
        offers: [
          { "@type": "Offer", name: "Free", price: "0", priceCurrency: "EUR" },
          { "@type": "Offer", name: "Plus Monthly", price: "9", priceCurrency: "EUR", description: "Per month" },
          { "@type": "Offer", name: "Plus Yearly", price: "84", priceCurrency: "EUR", description: "Per year" },
          { "@type": "Offer", name: "Student", price: "24", priceCurrency: "EUR", description: "Per semester after first month free" },
        ],
      },
    ],
  };
}
