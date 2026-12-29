// Ping IndexNow (Bing/Yandex/Seznam/Naver share submissions) with every
// sitemap URL. Run after a production deploy: npm run indexnow
// Key file must be live at https://aeviaplan.com/<key>.txt first.
const KEY = "eb762f464b6a4b3d80761289f0e46838";
const HOST = "aeviaplan.com";

const sitemap = await (await fetch(`https://${HOST}/sitemap.xml`)).text();
const urlList = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
if (!urlList.length) throw new Error("No URLs found in live sitemap");

const body = { host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList };
for (const endpoint of ["https://api.indexnow.org/indexnow", "https://www.bing.com/indexnow"]) {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  console.log(endpoint, res.status, (await res.text()).slice(0, 200));
  // 200 = accepted, 202 = accepted, key validation pending. Anything else fails loudly.
  if (res.status !== 200 && res.status !== 202) process.exitCode = 1;
}
console.log(`Submitted ${urlList.length} URLs`);
