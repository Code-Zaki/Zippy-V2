// Reddit — Server 1: JSON publik reddit.com  |  Server 2: RapidSave
import { decodeEntities, stripTags } from "../lib/util.js";

async function postUrl(input, http) {
  let u = input;
  if (/redd\.it\/(?!.*\.(?:jpe?g|png|gif|mp4))/i.test(u) || /\/s\/[A-Za-z0-9]+/.test(u)) u = await http.resolveRedirect(u);
  const m = String(u).match(/comments\/([a-z0-9]+)/i);
  if (!m) throw new Error("Link bukan postingan Reddit (butuh /comments/<id>).");
  return { id: m[1], url: String(u).split("?")[0] };
}

export function parseRedditJson(json) {
  const post = json?.[0]?.data?.children?.[0]?.data;
  if (!post) throw new Error("Postingan tidak ditemukan.");
  const x = post.crosspost_parent_list?.[0] || post;
  const items = [];
  const rv = x.secure_media?.reddit_video || x.media?.reddit_video;
  if (rv?.fallback_url) {
    const mp4 = rv.fallback_url.replace(/\?.*$/, "");
    const q = (mp4.match(/DASH_(\d+)/) || [])[1];
    items.push({ kind: "video", label: `MP4 ${q ? q + "p" : ""} (tanpa suara)`.replace("  ", " "), quality: q ? `${q}p` : "", ext: "mp4", url: mp4 });
    if (rv.has_audio !== false) {
      const base = mp4.replace(/DASH_\d+\.mp4$/, "");
      items.push({ kind: "audio", label: "Audio (suara video)", ext: "mp4", url: `${base}DASH_AUDIO_128.mp4` });
    }
  } else if (x.is_gallery && x.media_metadata) {
    for (const { media_id } of x.gallery_data?.items || []) {
      const mm = x.media_metadata[media_id];
      const ext = (mm?.m || "image/jpeg").split("/")[1].replace("jpeg", "jpg");
      if (mm?.status === "valid") items.push({ kind: "image", label: "Foto", ext, url: `https://i.redd.it/${media_id}.${ext}` });
    }
  } else if (x.post_hint === "image" || /\.(jpe?g|png|gif|webp)(\?|$)/i.test(x.url_overridden_by_dest || "")) {
    const u = x.url_overridden_by_dest;
    items.push({ kind: "image", label: "Foto", ext: (u.match(/\.(\w+)(?:\?|$)/) || [])[1] || "jpg", url: u });
  } else if (x.preview?.reddit_video_preview?.fallback_url) {
    items.push({ kind: "video", label: "MP4 (GIF)", ext: "mp4", url: x.preview.reddit_video_preview.fallback_url });
  }
  if (!items.length) throw new Error("Postingan ini tidak berisi video/foto yang bisa diunduh.");
  const thumb = decodeEntities(x.preview?.images?.[0]?.source?.url || "") || (/^https?:/.test(x.thumbnail) ? x.thumbnail : "");
  return { title: x.title || "Reddit", author: x.author ? `u/${x.author}` : "", thumbnail: thumb, items };
}

export function parseRapidSave(html, url) {
  const m =
    html.match(/class="downloadbutton"[^>]*href="([^"]+)"/i) ||
    html.match(/href="([^"]*sd\.rapidsave\.com\/download\.php[^"]*)"/i) ||
    html.match(/href="([^"]*download\.php\?[^"]*)"/i);
  if (!m || m[1].startsWith("/") || m[1].includes("reddit-downloader-bot")) {
    throw new Error(/Reddit is limiting/i.test(html) ? "RapidSave sedang dibatasi Reddit. Coba lagi nanti." : "Tautan unduhan RapidSave tidak ditemukan.");
  }
  const dl = decodeEntities(m[1]);
  const slug = (url.match(/comments\/[^/]+\/([^/?#]+)/) || [])[1];
  const title = stripTags((html.match(/class="text-center">([^<]+)<\/p>/i) || [])[1] || "") || (slug ? decodeURIComponent(slug.replace(/_/g, " ")) : "Reddit");
  const poster = (html.match(/<video[^>]+poster="([^">]+)"/i) || [])[1] || "";
  return { title, thumbnail: decodeEntities(poster), items: [{ kind: "video", label: "MP4", ext: "mp4", url: dl }] };
}

export const redditProviders = [
  {
    id: "reddit-json",
    name: "Reddit JSON",
    async run(input, { http }) {
      const { id } = await postUrl(input, http);
      const r = await http.get(`https://www.reddit.com/comments/${id}/.json?raw_json=1`, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; ZippyBot/1.0)", Accept: "application/json" },
      });
      if (r.status === 403 || r.status === 429) throw new Error(`Reddit menolak permintaan (HTTP ${r.status}).`);
      return parseRedditJson(r.json());
    },
  },
  {
    id: "reddit-rapidsave",
    name: "RapidSave",
    async run(input, { http }) {
      const { url } = await postUrl(input, http);
      const r = await http.get(`https://rapidsave.com/info?url=${encodeURIComponent(url)}`, { headers: { Referer: "https://rapidsave.com/", Accept: "text/html" } });
      return parseRapidSave(r.text, url);
    },
  },
];
