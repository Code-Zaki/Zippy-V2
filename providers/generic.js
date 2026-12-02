// Generic ("berbagai sumber") — link file langsung, atau halaman web apa pun dengan media.
//   Server 1: Open Graph / tag <video>/<audio>   |   Server 2: pindai semua URL media di dalam halaman
import { UA } from "../lib/net.js";
import { decodeEntities, extFromUrl, firstMeta, kindFromExt, metaMap, stripTags, tags } from "../lib/util.js";

const MEDIA_EXT = /\.(mp4|webm|mov|m4v|m3u8|mp3|m4a|aac|wav|flac|ogg|opus|jpe?g|png|webp|gif|avif)(?:[?#]|$)/i;

export function isDirectMedia(url) {
  try {
    return MEDIA_EXT.test(new URL(url).pathname + "#");
  } catch {
    return false;
  }
}

function directResult(url) {
  const ext = extFromUrl(url, "bin");
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "file");
  return {
    title: name.replace(/\.[a-z0-9]+$/i, "") || "File",
    thumbnail: kindFromExt(ext) === "image" ? url : "",
    items: [{ kind: kindFromExt(ext, "video"), label: ext.toUpperCase(), ext, url }],
  };
}

const abs = (u, base) => {
  try {
    return new URL(decodeEntities(u), base).toString();
  } catch {
    return "";
  }
};

export function parseOg(html, base) {
  const meta = metaMap(html);
  const items = [];
  const add = (kind, u, label, ext) => {
    const url = abs(u, base);
    if (url && /^https?:/.test(url) && !items.some((i) => i.url === url)) {
      items.push({ kind, label, ext: ext || extFromUrl(url) || (kind === "video" ? "mp4" : kind === "audio" ? "mp3" : "jpg"), url });
    }
  };
  for (const k of ["og:video:secure_url", "og:video:url", "og:video", "twitter:player:stream"]) for (const u of meta[k] || []) add("video", u, "Video");
  for (const k of ["og:audio:secure_url", "og:audio:url", "og:audio"]) for (const u of meta[k] || []) add("audio", u, "Audio");
  for (const t of tags(html, "video")) {
    if (t.attrs.src) add("video", t.attrs.src, "Video");
    for (const s of t.inner.match(/<source\b[^>]*>/gi) || []) {
      const m = s.match(/src=["']([^"']+)["']/i);
      if (m) add("video", m[1], "Video");
    }
  }
  for (const t of tags(html, "audio")) if (t.attrs.src) add("audio", t.attrs.src, "Audio");
  const img = firstMeta(meta, "og:image:secure_url", "og:image", "twitter:image");
  if (!items.length && img) add("image", img, "Gambar");
  const title = decodeEntities(firstMeta(meta, "og:title", "twitter:title")) || stripTags((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "") || "Halaman web";
  return { title, thumbnail: abs(img, base), items };
}

export function scanPage(html, base) {
  const urls = new Set();
  const re = /(?:https?:)?(?:\\?\/){2}(?:[^\s"'<>\\]|\\\/)+?\.(?:mp4|webm|mov|m4v|m3u8|mp3|m4a|wav|flac|ogg|jpe?g|png|webp|gif)(?:\?[^\s"'<>\\]*)?/gi;
  for (const m of html.matchAll(re)) {
    let u = m[0].replace(/\\\//g, "/").replace(/\\u0026/g, "&");
    if (u.startsWith("//")) u = "https:" + u;
    u = abs(u, base);
    if (u && !/(sprite|logo|favicon|icon|avatar|pixel|blank)/i.test(u)) urls.add(u);
  }
  const items = [...urls].slice(0, 40).map((url) => {
    const ext = extFromUrl(url);
    const kind = kindFromExt(ext, "video");
    return { kind, label: ext.toUpperCase(), ext, url };
  });
  const meta = metaMap(html);
  return { title: decodeEntities(firstMeta(meta, "og:title")) || stripTags((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "") || "Halaman web", thumbnail: abs(firstMeta(meta, "og:image"), base), items };
}

function make({ id, name, ua, parse }) {
  return {
    id,
    name,
    async run(input, { http }) {
      if (isDirectMedia(input)) return directResult(input);
      const r = await http.get(input, { headers: { "User-Agent": ua, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" } });
      const ct = String(r.headers?.["content-type"] || "");
      if (/^(video|audio|image)\//i.test(ct)) return directResult(r.url || input);
      const out = parse(r.text, r.url || input);
      if (!out.items.length) throw new Error("Tidak ada media yang ditemukan di halaman ini.");
      return out;
    },
  };
}

export const genericProviders = [
  make({ id: "generic-og", name: "Open Graph", ua: UA.chrome, parse: parseOg }),
  make({ id: "generic-scan", name: "Pindai Halaman", ua: UA.iphone, parse: scanPage }),
];
// Threads: bot Facebook mendapat og:video untuk postingan publik
export const threadsProviders = [
  make({ id: "threads-og", name: "Open Graph (bot)", ua: UA.facebookBot, parse: parseOg }),
  make({ id: "threads-scan", name: "Pindai Halaman", ua: UA.iphone, parse: scanPage }),
];
