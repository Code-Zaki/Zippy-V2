// X / Twitter — Server 1: FxTwitter API  |  Server 2: VxTwitter API
import { stripTags } from "../lib/util.js";

export function tweetRef(url) {
  const m = String(url).match(/(?:twitter|x|fxtwitter|vxtwitter|fixupx)\.com\/([A-Za-z0-9_]+)\/status(?:es)?\/(\d+)/i);
  if (!m) throw new Error("Link bukan postingan X/Twitter (butuh /status/<id>).");
  return { user: m[1], id: m[2] };
}

const resLabel = (u) => {
  const m = String(u).match(/\/(\d{3,4})x(\d{3,4})\//);
  return m ? `${Math.min(+m[1], +m[2])}p` : "";
};
const cleanText = (t) => stripTags(String(t || "").replace(/https:\/\/t\.co\/\S+/g, "")).slice(0, 120);

export function parseFx(json) {
  const t = json?.tweet;
  if (!t) throw new Error(json?.message || "Tweet tidak ditemukan.");
  const media = t.media || t.quote?.media;
  if (!media) throw new Error("Tweet ini tidak berisi media.");
  const items = [];
  for (const v of media.videos || []) {
    const variants = (v.formats || []).filter((f) => /mp4/i.test(f.container || "") || /\.mp4/.test(f.url || ""));
    if (variants.length) {
      for (const f of variants.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))) {
        const q = resLabel(f.url) || (f.bitrate ? `${Math.round(f.bitrate / 1000)}kbps` : "");
        items.push({ kind: "video", label: `MP4 ${q}`.trim(), quality: q, ext: "mp4", url: f.url });
      }
    } else if (v.url) {
      const q = v.height ? `${v.height}p` : resLabel(v.url);
      items.push({ kind: "video", label: `MP4 ${q}`.trim(), quality: q, ext: "mp4", url: v.url });
    }
  }
  for (const p of media.photos || []) items.push({ kind: "image", label: "Foto", ext: "jpg", url: p.url });
  const thumb = media.videos?.[0]?.thumbnail_url || media.photos?.[0]?.url || "";
  const name = t.author?.name || "";
  const text = cleanText(t.text);
  return { title: [name, text].filter(Boolean).join(" - ") || "Tweet", author: t.author?.screen_name ? `@${t.author.screen_name}` : name, thumbnail: thumb, items };
}

export function parseVx(json) {
  if (!json || (!json.media_extended && !json.mediaURLs)) throw new Error("Tweet tidak ditemukan.");
  const items = [];
  for (const m of json.media_extended || []) {
    if (m.type === "image") items.push({ kind: "image", label: "Foto", ext: "jpg", url: m.url });
    else {
      const q = m.size?.height ? `${m.size.height}p` : resLabel(m.url);
      items.push({ kind: "video", label: `MP4 ${q}`.trim(), quality: q, ext: "mp4", url: m.url });
    }
  }
  if (!items.length) for (const u of json.mediaURLs || []) items.push({ kind: /\.(jpg|png|webp)/i.test(u) ? "image" : "video", label: "Media", url: u });
  if (!items.length) throw new Error("Tweet ini tidak berisi media.");
  const thumb = json.media_extended?.[0]?.thumbnail_url || json.media_extended?.[0]?.url || "";
  return {
    title: [json.user_name, cleanText(json.text)].filter(Boolean).join(" - ") || "Tweet",
    author: json.user_screen_name ? `@${json.user_screen_name}` : json.user_name || "",
    thumbnail: thumb,
    items,
  };
}

export const twitterProviders = [
  {
    id: "twitter-fx",
    name: "FxTwitter",
    async run(input, { http }) {
      const { id } = tweetRef(input);
      const r = await http.get(`https://api.fxtwitter.com/status/${id}`, { headers: { Accept: "application/json" } });
      return parseFx(r.json());
    },
  },
  {
    id: "twitter-vx",
    name: "VxTwitter",
    async run(input, { http }) {
      const { user, id } = tweetRef(input);
      const r = await http.get(`https://api.vxtwitter.com/${user}/status/${id}`, { headers: { Accept: "application/json" } });
      return parseVx(r.json());
    },
  },
];
