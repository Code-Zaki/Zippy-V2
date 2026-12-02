// Instagram — Server 1: FastDL  |  Server 2: Embed langsung (tanpa situs pihak ketiga)
import { UA } from "../lib/net.js";
import { decodeEntities, parseAttrs, stripTags, tags } from "../lib/util.js";

export function igShortcode(url) {
  const m = String(url).match(/instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  if (!m) {
    if (/instagram\.com\/stories\//i.test(url)) throw new Error("Story Instagram butuh login dan belum didukung.");
    throw new Error("Link bukan postingan/reel Instagram.");
  }
  return m[1];
}

function describe(url, code) {
  const user = (url.match(/instagram\.com\/([A-Za-z0-9_.]+)\/(?:p|reel|reels|tv)\//i) || [])[1];
  const type = /\/reel/i.test(url) ? "Reel" : /\/tv\//i.test(url) ? "Video" : "Post";
  return `${user && !["p", "reel", "reels", "tv"].includes(user) ? "@" + user + " - " : ""}Instagram ${type} (${code})`;
}

/** Ambil HTML hasil FastDL (JSON {data: html} atau potongan JS innerHTML = "..."). */
export function extractFastDlHtml(data) {
  let d = data;
  if (typeof d === "string") {
    try {
      const j = JSON.parse(d);
      if (j && typeof j === "object") d = j;
    } catch {}
  }
  let html = d && typeof d === "object" ? d.data : d;
  if (typeof html !== "string") return "";
  const i = html.indexOf('innerHTML = "');
  if (i !== -1) {
    const start = i + 13;
    const end = html.lastIndexOf('"');
    if (end > start) {
      const raw = html.slice(start, end);
      try {
        return JSON.parse(`"${raw}"`);
      } catch {
        return raw.replace(/\\"/g, '"').replace(/\\\//g, "/").replace(/\\n/g, "");
      }
    }
  }
  return html;
}

export function parseFastDl(html, url, code) {
  const items = [];
  const seen = new Set();
  for (const a of tags(html, "a")) {
    const href = decodeEntities(a.attrs.href || "");
    if (!/^https?:\/\//i.test(href) || /fastdl\.to\/?$|indown\.net\/?$/.test(href) || seen.has(href)) continue;
    const text = (stripTags(a.inner) + " " + (a.attrs.title || "")).toLowerCase();
    if (!/download|unduh|video|photo|foto|image|hd|mp4/.test(text + href)) continue;
    seen.add(href);
    const isImg = /photo|foto|image|jpg|jpeg|webp|png/.test(text) || /\.(jpe?g|png|webp)(\?|$)/i.test(href);
    items.push(isImg ? { kind: "image", label: "Foto", ext: "jpg", url: href } : { kind: "video", label: "MP4", ext: "mp4", url: href });
  }
  const img = html.match(/<img[^>]+(?:data-src|src)=["'](https?:[^"']+)["']/i);
  const cap = stripTags((html.match(/class=["'][^"']*download-items__title[^"']*["'][^>]*>([\s\S]*?)<\//i) || [])[1] || "");
  return {
    title: cap.length > 3 && !/download/i.test(cap) ? cap.slice(0, 90) : describe(url, code),
    thumbnail: img ? decodeEntities(img[1]) : items.find((i) => i.kind === "image")?.url || "",
    items,
  };
}

/** Parser JSON `shortcode_media` dari halaman embed. */
export function parseEmbed(htmlText, url, code) {
  const text = htmlText.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  const key = '"shortcode_media":';
  const at = text.indexOf(key);
  if (at === -1) throw new Error("Data media tidak ditemukan di halaman embed (postingan privat / dibatasi).");
  const start = at + key.length;
  let depth = 0;
  let end = -1;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (ch === "\\") i++;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      end = i + 1;
      break;
    }
  }
  if (end === -1) throw new Error("Data embed tidak lengkap.");
  const media = JSON.parse(text.slice(start, end));
  const items = [];
  const add = (n) => {
    const src = n.video_url || n.display_url;
    if (src) items.push(n.is_video ? { kind: "video", label: "MP4", ext: "mp4", url: src } : { kind: "image", label: "Foto", ext: "jpg", url: src });
  };
  if (media.edge_sidecar_to_children?.edges) media.edge_sidecar_to_children.edges.forEach((e) => add(e.node));
  else add(media);
  const caption = media.edge_media_to_caption?.edges?.[0]?.node?.text;
  return {
    title: caption ? caption.replace(/\s+/g, " ").slice(0, 90) : describe(url, code),
    author: media.owner?.username ? `@${media.owner.username}` : "",
    thumbnail: media.display_url || items[0]?.url || "",
    items,
  };
}

let tokenCache = { at: 0, exp: "", token: "" };
async function fastdlToken(http) {
  if (tokenCache.token && Date.now() - tokenCache.at < 10 * 60 * 1000) return tokenCache;
  try {
    const r = await http.get("https://fastdl.to/en", { headers: { "User-Agent": UA.chrome } });
    const exp = (r.text.match(/k_exp\s*=\s*["']([^"']+)["']/) || [])[1];
    const token = (r.text.match(/k_token\s*=\s*["']([^"']+)["']/) || [])[1];
    if (exp && token) tokenCache = { at: Date.now(), exp, token };
  } catch {}
  return tokenCache;
}

export const instagramProviders = [
  {
    id: "instagram-fastdl",
    name: "FastDL",
    async run(input, { http }) {
      const code = igShortcode(input);
      const clean = input.split("?")[0];
      const tk = await fastdlToken(http);
      const form = { q: clean, t: "media", lang: "en", v: "v2" };
      if (tk.token) Object.assign(form, { k_exp: tk.exp, k_token: tk.token });
      const r = await http.post("https://fastdl.to/api/ajaxSearch", {
        form,
        headers: { "X-Requested-With": "XMLHttpRequest", Origin: "https://fastdl.to", Referer: "https://fastdl.to/en" },
      });
      const html = extractFastDlHtml(r.text);
      const out = parseFastDl(html, clean, code);
      if (!out.items.length) throw new Error("Media tidak ditemukan. Postingan mungkin privat.");
      return out;
    },
  },
  {
    id: "instagram-embed",
    name: "Embed Langsung",
    async run(input, { http }) {
      const code = igShortcode(input);
      const r = await http.get(`https://www.instagram.com/p/${code}/embed/captioned/`, {
        headers: { "User-Agent": UA.iphone, Accept: "text/html,application/xhtml+xml" },
      });
      const out = parseEmbed(r.text, input, code);
      if (!out.items.length) throw new Error("Media tidak ditemukan.");
      return out;
    },
  },
];
