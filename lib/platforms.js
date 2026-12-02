// Daftar platform & deteksi dari URL.
export const PLATFORMS = [
  { id: "tiktok", name: "TikTok", hosts: ["tiktok.com", "tiktokv.com", "tiktokcdn.com"] },
  { id: "instagram", name: "Instagram", hosts: ["instagram.com", "instagr.am", "ig.me"] },
  { id: "youtube", name: "YouTube", hosts: ["youtube.com", "youtu.be", "youtube-nocookie.com", "music.youtube.com"] },
  { id: "twitter", name: "X / Twitter", hosts: ["twitter.com", "x.com", "t.co", "fxtwitter.com", "vxtwitter.com", "fixupx.com"] },
  { id: "facebook", name: "Facebook", hosts: ["facebook.com", "fb.watch", "fb.com", "fb.me", "m.facebook.com"] },
  { id: "threads", name: "Threads", hosts: ["threads.net", "threads.com"] },
  { id: "pinterest", name: "Pinterest", hosts: ["pinterest.com", "pin.it", "pinterest.co.uk", "id.pinterest.com"] },
  { id: "reddit", name: "Reddit", hosts: ["reddit.com", "redd.it", "v.redd.it"] },
  { id: "bilibili", name: "Bilibili", hosts: ["bilibili.com", "b23.tv", "bilibili.tv"] },
];

export const GENERIC = { id: "generic", name: "Web / Link langsung" };
export const DEMO = { id: "demo", name: "Demo" };

export function hostMatches(host, domain) {
  return host === domain || host.endsWith("." + domain);
}

export function detectPlatform(url, { demo = false } = {}) {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
  if (demo && host === "demo.zippy.local") return DEMO;
  for (const p of PLATFORMS) if (p.hosts.some((d) => hostMatches(host, d))) return p;
  return GENERIC;
}
