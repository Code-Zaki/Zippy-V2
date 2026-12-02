// Util umum: HTML helpers, ekstraksi URL, nama file, token download bertanda tangan.
import { createHmac, timingSafeEqual } from "node:crypto";

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s) {
  if (!s) return "";
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
function safeCodePoint(n) {
  try {
    return String.fromCodePoint(n);
  } catch {
    return "";
  }
}

export function stripTags(html) {
  return decodeEntities(String(html || "").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** Ambil semua tag <name ...>inner</name> sebagai { attrs, inner, raw }. */
export function tags(html, name) {
  const out = [];
  const re = new RegExp(`<${name}\\b([^>]*)>([\\s\\S]*?)<\\/${name}>`, "gi");
  let m;
  while ((m = re.exec(html || ""))) out.push({ attrs: parseAttrs(m[1]), inner: m[2], raw: m[0] });
  return out;
}

export function parseAttrs(str) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  while ((m = re.exec(str || ""))) attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return attrs;
}

/** Meta tag (og:*, twitter:*, name=...) menjadi map { property: [values] }. */
export function metaMap(html) {
  const map = {};
  const re = /<meta\b([^>]*)>/gi;
  let m;
  while ((m = re.exec(html || ""))) {
    const a = parseAttrs(m[1]);
    const key = (a.property || a.name || "").toLowerCase();
    if (key && a.content) (map[key] ||= []).push(a.content);
  }
  return map;
}

export function firstMeta(map, ...keys) {
  for (const k of keys) if (map[k]?.[0]) return map[k][0];
  return "";
}

/** Ambil URL pertama dari teks bebas yang ditempel pengguna. */
export function extractUrl(text) {
  if (!text) return "";
  const m = String(text).match(/https?:\/\/[^\s<>"']+/i);
  let u = m ? m[0] : String(text).trim();
  if (!/^https?:\/\//i.test(u)) {
    if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(u)) u = "https://" + u;
    else return "";
  }
  return u.replace(/[)\].,;]+$/, "");
}

export function sanitizeFilename(name, max = 80) {
  let s = String(name || "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/:*?"<>|#%{}$!`'@+=^~]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > max) s = s.slice(0, max).trim();
  return s.replace(/^\.+/, "") || "zippy";
}

export function extFromUrl(url, fallback = "") {
  try {
    const p = new URL(url).pathname;
    const m = p.match(/\.([a-z0-9]{2,5})$/i);
    if (m) return m[1].toLowerCase();
  } catch {}
  return fallback;
}

const KIND_BY_EXT = {
  mp4: "video", webm: "video", mov: "video", mkv: "video", m4v: "video", m3u8: "video", ts: "video",
  mp3: "audio", m4a: "audio", aac: "audio", wav: "audio", flac: "audio", ogg: "audio", opus: "audio",
  jpg: "image", jpeg: "image", png: "image", webp: "image", gif: "image", avif: "image",
  pdf: "file", zip: "file",
};
export function kindFromExt(ext, fallback = "file") {
  return KIND_BY_EXT[String(ext).toLowerCase()] || fallback;
}

export function qualityRank(label) {
  const s = String(label || "").toLowerCase();
  const m = s.match(/(\d{3,4})\s*p/) || s.match(/(\d{3,4})\s*x\s*(\d{3,4})/);
  if (m) return m[2] ? Math.max(+m[1], +m[2]) : +m[1];
  if (/hd|high/.test(s)) return 720;
  if (/sd|low/.test(s)) return 360;
  return 0;
}

/* ---------- Token download bertanda tangan (HMAC) ---------- */
const b64u = (buf) => Buffer.from(buf).toString("base64url");

export function signToken(payload, secret) {
  const body = b64u(JSON.stringify(payload));
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyToken(token, secret, now = Date.now()) {
  if (typeof token !== "string" || token.length > 8192) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expect = createHmac("sha256", secret).update(body).digest();
  let given;
  try {
    given = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (given.length !== expect.length || !timingSafeEqual(given, expect)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!p || typeof p.u !== "string") return null;
    if (p.e && now > p.e * 1000) return null;
    return p;
  } catch {
    return null;
  }
}

export function withTimeout(promise, ms, label = "Operasi") {
  let t;
  const timeout = new Promise((_, rej) => {
    t = setTimeout(() => rej(new Error(`${label} melebihi batas waktu ${Math.round(ms / 1000)} dtk`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
