// Pinterest — Server 1: parse halaman pin  |  Server 2: PinResource API
import { UA } from "../lib/net.js";
import { decodeEntities, firstMeta, metaMap } from "../lib/util.js";

async function pinId(input, http) {
  let u = input;
  if (/pin\.it\//i.test(u)) u = await http.resolveRedirect(u);
  const m = String(u).match(/\/pin\/(?:[^/]*--)?(\d+)/);
  if (!m) throw new Error("Link bukan pin Pinterest.");
  return m[1];
}

export function parsePinPage(html) {
  const meta = metaMap(html);
  const items = [];
  const vids = [...new Set((html.match(/https:\\?\/\\?\/v\d*\.pinimg\.com[^"'\\\s]+?\.mp4/g) || []).map((s) => s.replace(/\\\//g, "/")))];
  for (const v of vids) items.push({ kind: "video", label: "MP4", ext: "mp4", url: v });
  const ogImg = firstMeta(meta, "og:image");
  const origs = [...new Set((html.match(/https:\/\/i\.pinimg\.com\/originals\/[^"'\\\s]+\.(?:jpg|jpeg|png|webp|gif)/gi) || []))];
  if (!vids.length) {
    const img = origs[0] || ogImg;
    if (img) items.push({ kind: "image", label: "Foto (asli)", ext: (img.match(/\.(\w+)$/) || [])[1] || "jpg", url: img.replace(/\/\d+x\//, "/originals/") });
  }
  return { title: decodeEntities(firstMeta(meta, "og:title", "twitter:title")) || "Pinterest", thumbnail: ogImg, items };
}

export function parsePinResource(json) {
  const d = json?.resource_response?.data;
  if (!d) throw new Error(json?.resource_response?.error?.message || "Pin tidak ditemukan.");
  const items = [];
  const list = d.videos?.video_list || d.story_pin_data?.pages?.flatMap((p) => p.blocks?.map((b) => b.video?.video_list) || []).find(Boolean);
  if (list) {
    const best = Object.entries(list)
      .filter(([k, v]) => v?.url && /\.mp4/.test(v.url) && !/HLS/i.test(k))
      .sort((a, b) => (b[1].height || 0) - (a[1].height || 0));
    for (const [, v] of best.slice(0, 3)) items.push({ kind: "video", label: `MP4 ${v.height ? v.height + "p" : ""}`.trim(), quality: v.height ? `${v.height}p` : "", ext: "mp4", url: v.url });
  }
  if (!items.length) {
    const img = d.images?.orig?.url || d.images?.["736x"]?.url;
    if (img) items.push({ kind: "image", label: "Foto (asli)", ext: (img.match(/\.(\w+)$/) || [])[1] || "jpg", url: img });
  }
  return {
    title: d.title || d.grid_title || d.description?.slice(0, 90) || "Pinterest",
    author: d.pinner?.full_name || d.pinner?.username || "",
    thumbnail: d.images?.["736x"]?.url || d.images?.orig?.url || "",
    items,
  };
}

export const pinterestProviders = [
  {
    id: "pinterest-page",
    name: "Halaman Pin",
    async run(input, { http }) {
      const id = await pinId(input, http);
      const r = await http.get(`https://www.pinterest.com/pin/${id}/`, { headers: { "User-Agent": UA.chrome, Accept: "text/html" } });
      const out = parsePinPage(r.text);
      if (!out.items.length) throw new Error("Media pin tidak ditemukan.");
      return out;
    },
  },
  {
    id: "pinterest-api",
    name: "PinResource API",
    async run(input, { http }) {
      const id = await pinId(input, http);
      const data = encodeURIComponent(JSON.stringify({ options: { id, field_set_key: "auth_web_main_pin" }, context: {} }));
      const r = await http.get(`https://www.pinterest.com/resource/PinResource/get/?source_url=/pin/${id}/&data=${data}`, {
        headers: { Accept: "application/json", "X-Requested-With": "XMLHttpRequest", "X-Pinterest-AppState": "active", "User-Agent": UA.chrome },
      });
      const out = parsePinResource(r.json());
      if (!out.items.length) throw new Error("Media pin tidak ditemukan.");
      return out;
    },
  },
];
