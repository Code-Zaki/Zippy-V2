// TikTok — Server 1: tikdownloader.io  |  Server 2: tiktokio.com
import { UA } from "../lib/net.js";
import { decodeEntities, parseAttrs, stripTags, tags } from "../lib/util.js";


export async function normalizeTikTokUrl(input, http) {
  let u = new URL(input);
  if (/(^|\.)(vm|vt)\.tiktok\.com$/i.test(u.hostname) || /^\/t\/|^\/[A-Za-z0-9]{6,12}\/?$/.test(u.pathname)) {
    u = new URL(await http.resolveRedirect(u.toString(), { headers: { "User-Agent": UA.iphone } }));
  }
  if (/ec\/mall|cart_item|tts_mercurius/.test(u.toString())) throw new Error("Link ini halaman TikTok Shop, bukan video/foto.");
  u.search = "";
  u.hash = "";
  if (!/\/(video|photo)\/\d+/.test(u.pathname) && !/\/v\/\d+/.test(u.pathname)) {
    throw new Error("Link bukan postingan video/foto TikTok.");
  }
  return u.toString();
}

const fixAmp = (s) => decodeEntities(String(s || "").replace(/&#38;/g, "&"));
const authorOf = (url) => (url.match(/@([^/]+)/) || [])[1] || "";

/** Parser HTML tikdownloader.io (diekspor untuk test). */
export function parseTikDownloader(html, url) {
  const items = [];
  const title = stripTags((html.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1] || "") || "TikTok";
  const thumb = fixAmp((html.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] || "");
  let mp4n = 0;
  for (const a of tags(html, "a")) {
    const href = fixAmp(a.attrs.href);
    if (!/^https?:\/\//i.test(href)) continue;
    const text = stripTags(a.inner).toLowerCase();
    const cls = a.attrs.class || "";
    if (/mp3|audio|music/.test(text)) items.push({ kind: "audio", label: "MP3", ext: "mp3", url: href });
    else if (/photo|foto|image|gambar/.test(text)) items.push({ kind: "image", label: "Foto", ext: "jpg", url: href });
    else if (/hd/.test(text)) items.push({ kind: "video", label: "MP4 HD", quality: "1080p", ext: "mp4", url: href });
    else if (/mp4|video|download/.test(text) || /tik-button-dl/.test(cls)) {
      mp4n++;
      items.push({ kind: "video", label: "MP4", quality: "720p", ext: "mp4", url: href, mirror: mp4n > 1 });
    }
  }
  // slideshow foto
  const seen = new Set(items.map((i) => i.url));
  for (const div of html.match(/<div[^>]*class=["'][^"']*(?:image-item|photo-item)[^"']*["'][\s\S]*?<\/div>/gi) || []) {
    const href = (div.match(/href=["']([^"']+)["']/i) || [])[1];
    const src = (div.match(/src=["']([^"']+)["']/i) || [])[1];
    const u = fixAmp(href && href !== "#" ? href : src);
    if (u && !seen.has(u)) {
      seen.add(u);
      items.push({ kind: "image", label: "Foto", ext: "jpg", url: u });
    }
  }
  return { title, author: authorOf(url), thumbnail: thumb, items };
}

/** Parser HTML tiktokio.com. */
export function parseTikTokIO(html, url) {
  if (!html || /Please paste a valid link/i.test(html)) throw new Error("Link tidak valid atau gagal diambil dari tiktokio.");
  const title = stripTags((html.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1] || "") || "TikTok";
  const thumb = fixAmp((html.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] || "");
  const items = [];
  const seen = new Set();
  const push = (it) => {
    if (it.url && !seen.has(it.url)) {
      seen.add(it.url);
      items.push(it);
    }
  };
  let n = 0;
  for (const a of tags(html, "a")) {
    const cls = a.attrs.class || "";
    const href = fixAmp(a.attrs.href);
    if (!/download-btn/.test(cls) || !/^https?:\/\//i.test(href)) continue;
    const text = stripTags(a.inner).toLowerCase();
    if (/watermark/.test(text) && !/without|tanpa/.test(text)) continue;
    if (/mp3|music/.test(text) || /download-btn-purple/.test(cls)) push({ kind: "audio", label: "MP3", ext: "mp3", url: href });
    else if (/without watermark|download-btn-blue|download-btn-green/.test(text + " " + cls)) {
      n++;
      const hd = /download-btn-green|\(hd\)|1080/.test(text + " " + cls);
      push({ kind: "video", label: hd ? "MP4 HD" : "MP4", quality: hd ? "1080p" : "720p", ext: "mp4", url: href, mirror: n > 1 });
    }
  }
  for (const div of html.match(/<div[^>]*class=["'][^"']*image-item[^"']*["'][\s\S]*?<\/div>/gi) || []) {
    const href = (div.match(/href=["']([^"']+)["']/i) || [])[1];
    const src = (div.match(/src=["']([^"']+)["']/i) || [])[1];
    push({ kind: "image", label: "Foto", ext: "jpg", url: fixAmp(href && href !== "#" ? href : src) });
  }
  return { title, author: authorOf(url), thumbnail: thumb, items };
}

export const tiktokProviders = [
  {
    id: "tiktok-tikdownloader",
    name: "TikDownloader",
    async run(input, { http }) {
      const url = await normalizeTikTokUrl(input, http);
      const r = await http.post("https://tikdownloader.io/api/ajaxSearch", {
        form: { q: url, vt: "id" },
        headers: {
          "X-Requested-With": "XMLHttpRequest",
          Origin: "https://tikdownloader.io",
          Referer: "https://tikdownloader.io/id",
          Accept: "application/json, text/javascript, */*; q=0.01",
        },
      });
      const j = r.json();
      if (j.status !== "ok" || !j.data) throw new Error(j.msg || "Ekstraksi TikDownloader gagal.");
      const out = parseTikDownloader(String(j.data), url);
      if (!out.items.length) throw new Error("Tautan unduhan tidak ditemukan.");
      return out;
    },
  },
  {
    id: "tiktok-tiktokio",
    name: "TikTokIO",
    async run(input, { http }) {
      const url = await normalizeTikTokUrl(input, http);
      const r = await http.post("https://tiktokio.com/api-tik/html", {
        json: { vid: url, prefix: "tiktokio.com" },
        headers: { Origin: "https://tiktokio.com", Referer: "https://tiktokio.com/", Accept: "text/html,application/json" },
      });
      const html = r.text.trim().startsWith("{") ? String(safeJson(r.text)?.data ?? r.text) : r.text;
      const out = parseTikTokIO(html, url);
      if (!out.items.length) throw new Error("Tautan unduhan tidak ditemukan.");
      return out;
    },
  },
];

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
