// Facebook — Server 1: parse halaman (HD/SD)  |  Server 2: Open Graph via bot facebookexternalhit
import { UA } from "../lib/net.js";
import { decodeEntities, firstMeta, metaMap } from "../lib/util.js";

async function normalize(input, http) {
  const u = new URL(input);
  if (/(^|\.)fb\.watch$|\/share\/(v|r|p)\//i.test(u.toString())) return http.resolveRedirect(u.toString(), { headers: { "User-Agent": UA.chrome } });
  return u.toString();
}

const unescapeJson = (s) => {
  try {
    return JSON.parse(`"${s}"`);
  } catch {
    return s.replace(/\\\//g, "/").replace(/\\u0025/g, "%").replace(/\\u0026/g, "&");
  }
};

export function parseFbPage(html) {
  const meta = metaMap(html);
  const items = [];
  const grab = (re) => {
    const m = html.match(re);
    return m ? unescapeJson(m[1]) : "";
  };
  const hd = grab(/"(?:browser_native_hd_url|playable_url_quality_hd)":"([^"]+)"/);
  const sd = grab(/"(?:browser_native_sd_url|playable_url)":"([^"]+)"/);
  if (hd) items.push({ kind: "video", label: "MP4 HD", quality: "720p", ext: "mp4", url: hd });
  if (sd && sd !== hd) items.push({ kind: "video", label: "MP4 SD", quality: "360p", ext: "mp4", url: sd });
  const title = decodeEntities(firstMeta(meta, "og:title", "twitter:title")) || "Facebook Video";
  return { title, thumbnail: firstMeta(meta, "og:image"), items };
}

export function parseFbOg(html) {
  const meta = metaMap(html);
  const items = [];
  const video = firstMeta(meta, "og:video:secure_url", "og:video:url", "og:video");
  if (video) items.push({ kind: "video", label: "MP4", quality: "360p", ext: "mp4", url: video });
  const image = firstMeta(meta, "og:image");
  if (!video && image) items.push({ kind: "image", label: "Foto", ext: "jpg", url: image });
  return { title: decodeEntities(firstMeta(meta, "og:title", "twitter:title")) || "Facebook", thumbnail: image, items };
}

const HEADERS = { Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" };

export const facebookProviders = [
  {
    id: "facebook-page",
    name: "Halaman (HD/SD)",
    async run(input, { http }) {
      const url = await normalize(input, http);
      const r = await http.get(url, { headers: { ...HEADERS, "User-Agent": UA.chrome, "Sec-Fetch-Mode": "navigate" } });
      const out = parseFbPage(r.text);
      if (!out.items.length) throw new Error("Video tidak ditemukan. Mungkin privat atau butuh login.");
      return out;
    },
  },
  {
    id: "facebook-og",
    name: "Open Graph",
    async run(input, { http }) {
      const url = await normalize(input, http);
      const r = await http.get(url, { headers: { ...HEADERS, "User-Agent": UA.facebookBot } });
      const out = parseFbOg(r.text);
      if (!out.items.length) throw new Error("Media publik tidak ditemukan.");
      return out;
    },
  },
];
