import type { MetadataRoute } from "next";
export default function sitemap(): MetadataRoute.Sitemap { const b="https://aeviaplan.com"; return [
 {url:b,changeFrequency:"weekly",priority:1},
 {url:`${b}/for-working-students`,changeFrequency:"weekly",priority:.95},
 {url:`${b}/capacity-checker`,changeFrequency:"monthly",priority:.9},
 {url:`${b}/trial`,changeFrequency:"monthly",priority:.9},
 {url:`${b}/pricing`,changeFrequency:"monthly",priority:.85},
 {url:`${b}/compare`,changeFrequency:"monthly",priority:.8},
 ...["notion","motion","reclaim","fantastical","calendly"].map(n=>({url:`${b}/compare/${n}-alternative`,changeFrequency:"monthly" as const,priority:.75})),
 {url:`${b}/et`,changeFrequency:"weekly",priority:.9},
 {url:`${b}/privacy`,changeFrequency:"yearly",priority:.3},
 {url:`${b}/terms`,changeFrequency:"yearly",priority:.3},
 {url:`${b}/accessibility`,changeFrequency:"yearly",priority:.3},
]; }
