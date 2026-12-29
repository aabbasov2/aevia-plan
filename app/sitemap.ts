import type { MetadataRoute } from "next";
export default function sitemap(): MetadataRoute.Sitemap { const b="https://aeviaplan.com"; const now=new Date(); return [
 {url:b,lastModified:now,changeFrequency:"weekly",priority:1},
 {url:`${b}/for-working-students`,lastModified:now,changeFrequency:"weekly",priority:.95},
 {url:`${b}/capacity-checker`,lastModified:now,changeFrequency:"monthly",priority:.9},
 {url:`${b}/pricing`,lastModified:now,changeFrequency:"monthly",priority:.85},
 {url:`${b}/compare`,lastModified:now,changeFrequency:"monthly",priority:.8},
 ...["notion","motion","reclaim","fantastical","calendly"].map(n=>({url:`${b}/compare/${n}-alternative`,lastModified:now,changeFrequency:"monthly" as const,priority:.75})),
 {url:`${b}/et`,lastModified:now,changeFrequency:"weekly",priority:.9},
 {url:`${b}/privacy`,changeFrequency:"yearly",priority:.3},
 {url:`${b}/terms`,changeFrequency:"yearly",priority:.3},
 {url:`${b}/accessibility`,changeFrequency:"yearly",priority:.3},
]; }
