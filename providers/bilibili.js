// Bilibili — API publik (Referer wajib, diteruskan lewat proxy unduhan)
import { UA } from "../lib/net.js";

const REF = { Referer: "https://www.bilibili.com/", Origin: "https://www.bilibili.com" };

async function bvid(input, http) {
  let u = input;
  if (/b23\.tv\//i.test(u)) u = await http.resolveRedirect(u);
  const m = String(u).match(/(BV[0-9A-Za-z]{10})/);
  if (!m) throw new Error("Link bukan video Bilibili (butuh BV...).");
  return m[1];
}

export const bilibiliProviders = [
  {
    id: "bilibili-api",
    name: "Bilibili API",
    async run(input, { http }) {
      const id = await bvid(input, http);
      const H = { ...REF, "User-Agent": UA.chrome, Accept: "application/json" };
      const view = (await http.get(`https://api.bilibili.com/x/web-interface/view?bvid=${id}`, { headers: H })).json();
      if (view.code !== 0) throw new Error(view.message || "Video tidak ditemukan.");
      const d = view.data;
      const play = (await http.get(`https://api.bilibili.com/x/player/playurl?bvid=${id}&cid=${d.cid}&qn=64&fnval=0&platform=html5&high_quality=1`, { headers: H })).json();
      if (play.code !== 0 || !play.data?.durl?.length) throw new Error(play.message || "Tautan video tidak tersedia (mungkin butuh login/region).");
      const q = { 16: "360p", 32: "480p", 64: "720p", 80: "1080p" }[play.data.quality] || "";
      const items = play.data.durl.map((p, i) => ({
        kind: "video",
        label: `MP4 ${q}${play.data.durl.length > 1 ? ` (bagian ${i + 1})` : ""}`.trim(),
        quality: q,
        ext: "mp4",
        url: p.url,
        headers: REF,
      }));
      return { title: d.title, author: d.owner?.name || "", thumbnail: (d.pic || "").replace(/^http:/, "https:"), items };
    },
  },
];
