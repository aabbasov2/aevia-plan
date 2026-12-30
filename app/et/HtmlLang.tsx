"use client";

import { useEffect } from "react";

/**
 * /et is Estonian but the root layout renders <html lang="en"> for every
 * route (item 24). A per-route root layout would need a route-group
 * restructure; making the root layout read headers() would force every
 * marketing page dynamic. This sets document lang on mount and restores
 * it on leave; the section also carries lang="et" in SSR markup, and
 * hreflang alternates declare et/en/x-default for crawlers.
 */
export function HtmlLang({ lang }: { lang: string }) {
  useEffect(() => {
    const previous = document.documentElement.lang;
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = previous;
    };
  }, [lang]);
  return null;
}
