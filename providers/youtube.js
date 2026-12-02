// YouTube — Server 1: ytmp3.gg (convert1s)  |  Server 2: ytmp3 worker
import { sleep } from "../lib/util.js";

export function ytId(url) {
  const m = String(url).match(/(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?|shorts|live)\/|.*[?&]v=)|youtu\.be\/)([^"&?/\s]{11})/i);
  if (!m) {
    if (/[?&]list=/.test(url)) throw new Error("Link playlist belum didukung. Tempel link satu video.");
    throw new Error("Link bukan video YouTube.");
  }
  return m[1];
}

async function meta(http, id) {
  try {
    const r = await http.get(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${id}&format=json`, { timeout: 8000 });
    const j = r.json();
    return { title: j.title || "YouTube Video", author: j.author_name || "", thumbnail: j.thumbnail_url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
  } catch {
    return { title: "YouTube Video", author: "", thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
  }
}

const C1_HEADERS = {
  Origin: "https://media.ytmp3.gg",
  Referer: "https://media.ytmp3.gg/",
  Accept: "application/json, text/plain, */*",
};

async function convert1s(http, watchUrl, format, quality) {
  const r = await http.post("https://hub.convert1s.com/api/download", {
    json: {
      url: watchUrl,
      os: "macos",
      output: { type: format === "mp4" ? "video" : "audio", format, quality },
      audio: { bitrate: "128k" },
    },
    headers: C1_HEADERS,
  });
  const j = r.json();
  if (!j || j.error || !j.statusUrl) throw new Error(j?.error || "Konversi ditolak server.");
  for (let i = 0; i < 30; i++) {
    await sleep(1500);
    const s = (await http.get(j.statusUrl, { headers: C1_HEADERS })).json();
    if (s?.status === "completed" && s.downloadUrl) return { url: s.downloadUrl, quality: j.selectedQuality || quality };
    if (s?.status === "error" || s?.status === "failed") throw new Error("Konversi gagal di server.");
  }
  throw new Error("Konversi terlalu lama.");
}

const WORKER = "https://fancy-sea-5d3d.holy-breeze-fec5.workers.dev";

async function workerConvert(http, key, id, f) {
  const H = { Origin: "https://ytmp3.gl", Referer: "https://ytmp3.gl/", Accept: "application/json, text/plain, */*" };
  const j = (await http.get(`${WORKER}/?m=i&k=${key}&v=${id}&f=${f}&_=${Date.now()}`, { headers: H })).json();
  if (!j || j.error) throw new Error("Server menolak permintaan.");
  let dl = j.downloadURL;
  if (j.status === "progress" && j.progressURL) {
    for (let i = 0; i < 25; i++) {
      await sleep(1500);
      const p = (await http.get(`${j.progressURL}&_=${Date.now()}`, { headers: H })).json();
      if (!p || p.error) break;
      if (p.downloadURL) dl = p.downloadURL;
      if (p.status === "download" && p.downloadURL) break;
    }
  }
  if (!dl) throw new Error("Tautan unduhan belum siap.");
  if (dl.startsWith("//")) dl = "https:" + dl;
  else if (dl.startsWith("/")) dl = WORKER + dl;
  return dl;
}

export const youtubeProviders = [
  {
    id: "youtube-convert1s",
    name: "YTMP3.gg",
    timeoutMs: 80000,
    async run(input, { http }) {
      const id = ytId(input);
      const watch = `https://www.youtube.com/watch?v=${id}`;
      const [m, ...res] = await Promise.all([
        meta(http, id),
        ...[["mp4", "720p"], ["mp4", "360p"], ["mp3", ""]].map(([f, q]) => convert1s(http, watch, f, q).then((v) => ({ f, ...v }), () => null)),
      ]);
      const items = res
        .filter(Boolean)
        .map((r) =>
          r.f === "mp4"
            ? { kind: "video", label: `MP4 ${r.quality}`, quality: r.quality, ext: "mp4", url: r.url }
            : { kind: "audio", label: "MP3", quality: "128kbps", ext: "mp3", url: r.url },
        );
      if (!items.length) throw new Error("Semua konversi gagal.");
      return { ...m, items };
    },
  },
  {
    id: "youtube-worker",
    name: "YTMP3.mobi",
    timeoutMs: 80000,
    async run(input, { http, config }) {
      const id = ytId(input);
      const [m, mp3, mp4] = await Promise.all([
        meta(http, id),
        workerConvert(http, config.ytmp3Key, id, "mp3").catch(() => null),
        workerConvert(http, config.ytmp3Key, id, "mp4").catch(() => null),
      ]);
      const items = [];
      if (mp4) items.push({ kind: "video", label: "MP4", quality: "720p", ext: "mp4", url: mp4 });
      if (mp3) items.push({ kind: "audio", label: "MP3", quality: "128kbps", ext: "mp3", url: mp3 });
      if (!items.length) throw new Error("Gagal mendapatkan tautan unduhan.");
      return { ...m, items };
    },
  },
];
