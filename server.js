// Zippy — server tanpa dependensi (Node >= 20).
//  /api/resolve  : analisis link (engine dual scraper)
//  /api/dl       : proxy unduhan bertoken (nama file rapi, Range, anti-SSRF)
//  /api/config   : info platform + mirror server untuk frontend
//  /api/health   : cek kesehatan (dipakai frontend untuk memilih mirror)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream";
import { config } from "./config.js";
import { createEngine, EngineError } from "./lib/engine.js";
import { openStream, UA } from "./lib/net.js";
import { PLATFORMS } from "./lib/platforms.js";
import { verifyToken } from "./lib/util.js";
import { buildRegistry } from "./providers/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const DEMO_ASSETS = path.join(__dirname, "demo-assets");
const VERSION = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8")).version;

export const registry = buildRegistry({ demo: config.demo });
export const engine = createEngine({ registry });

const MIME = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  webp: "image/webp", gif: "image/gif", ico: "image/x-icon", webmanifest: "application/manifest+json", txt: "text/plain; charset=utf-8",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", m4v: "video/mp4", mp3: "audio/mpeg", m4a: "audio/mp4",
  aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", avif: "image/avif",
};
const SAFE_INLINE = /^(video|audio|image)\//i;

const SEC_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data: blob: https: http:; media-src 'self' blob: https: http:; " +
    "connect-src 'self' https: http:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Range");
  res.setHeader("Access-Control-Expose-Headers", "Content-Length, Content-Range, Content-Disposition, Accept-Ranges");
  res.setHeader("Access-Control-Max-Age", "86400");
}

function sendJson(res, status, obj, extra = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": MIME.json, "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store", ...extra });
  res.end(body);
}

async function readJson(req, limit = 8 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error("Body terlalu besar"), { status: 413 });
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("JSON tidak valid"), { status: 400 });
  }
}

/* ---------- Rate limit (per IP, jendela 60 dtk) ---------- */
const hits = new Map();
function clientIp(req) {
  if (config.trustProxy) {
    const xf = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    if (xf) return xf;
  }
  return req.socket.remoteAddress || "unknown";
}
function rateLimited(req) {
  const ip = clientIp(req);
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > 60000) hits.delete(k);
  return arr.length > config.rateLimitPerMin;
}

/* ---------- Static ---------- */
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep) && file !== PUBLIC) return sendJson(res, 403, { error: "Forbidden" });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return sendJson(res, 404, { error: "Tidak ditemukan" });
    const ext = path.extname(file).slice(1).toLowerCase();
    const cache = ext === "html" || ext === "webmanifest" ? "no-cache" : "public, max-age=3600";
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Content-Length": st.size, "Cache-Control": cache, ...SEC_HEADERS });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------- Proxy unduhan ---------- */
let activeDownloads = 0;

function contentDisposition(name, inline) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function serveDemoFile(req, res, payload, inline) {
  const name = path.basename(new URL(payload.u).pathname);
  const file = path.join(DEMO_ASSETS, name);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return sendJson(res, 404, { error: "File demo tidak ada" });
    const ext = path.extname(name).slice(1);
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
    let start = 0;
    let end = st.size - 1;
    let status = 200;
    if (range) {
      if (range[1]) start = +range[1];
      if (range[2]) end = Math.min(+range[2], end);
      if (!range[1] && range[2]) {
        start = Math.max(0, st.size - +range[2]);
        end = st.size - 1;
      }
      status = 206;
    }
    const h = {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Content-Length": end - start + 1,
      "Accept-Ranges": "bytes",
      "Content-Disposition": contentDisposition(payload.n || name, inline),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    };
    if (status === 206) h["Content-Range"] = `bytes ${start}-${end}/${st.size}`;
    res.writeHead(status, h);
    fs.createReadStream(file, { start, end }).pipe(res);
  });
}

async function proxyDownload(req, res, payload, inline) {
  if (config.demo && new URL(payload.u).hostname === "demo.zippy.local") return serveDemoFile(req, res, payload, inline);
  if (activeDownloads >= config.maxConcurrentDownloads) return sendJson(res, 503, { error: "Server sedang sibuk. Coba lagi sebentar." }, { "Retry-After": "5" });

  activeDownloads++;
  let upstream;
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      activeDownloads--;
    }
  };
  res.on("close", () => {
    release();
    upstream?.destroy();
  });

  try {
    let url = payload.u;
    const headers = { "User-Agent": UA.chrome, Accept: "*/*", "Accept-Encoding": "identity", ...(payload.h || {}) };
    if (req.headers.range) headers.Range = req.headers.range;
    for (let i = 0; i < 6; i++) {
      upstream = await openStream(url, { headers, timeout: 30000 });
      const loc = upstream.headers.location;
      if (upstream.statusCode >= 300 && upstream.statusCode < 400 && loc) {
        upstream.resume();
        url = new URL(loc, url).toString();
        continue;
      }
      break;
    }
    const code = upstream.statusCode;
    if (code >= 400) {
      upstream.resume();
      return sendJson(res, 502, { error: `Sumber media menolak permintaan (HTTP ${code}). Tautan mungkin kedaluwarsa — analisis ulang linknya.` });
    }
    const upType = String(upstream.headers["content-type"] || "");
    if (/text\/html/i.test(upType)) {
      upstream.resume();
      return sendJson(res, 502, { error: "Sumber mengembalikan halaman web, bukan file media. Coba Server lain / analisis ulang." });
    }
    const len = Number(upstream.headers["content-length"] || 0);
    if (len > config.maxDownloadBytes) {
      upstream.resume();
      return sendJson(res, 413, { error: "File terlalu besar untuk diproses server ini." });
    }

    const ext = (payload.n || "").split(".").pop().toLowerCase();
    const type = MIME[ext] && !/octet-stream/.test(upType) ? (SAFE_INLINE.test(upType) ? upType : MIME[ext]) : upType || MIME[ext] || "application/octet-stream";
    const canInline = inline && SAFE_INLINE.test(type);
    const h = {
      "Content-Type": type,
      "Content-Disposition": contentDisposition(payload.n || "zippy", canInline),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": upstream.headers["accept-ranges"] || "bytes",
    };
    for (const k of ["content-length", "content-range"]) if (upstream.headers[k]) h[k.replace(/(^|-)(\w)/g, (m) => m.toUpperCase())] = upstream.headers[k];
    res.writeHead(code === 206 ? 206 : 200, h);
    if (req.method === "HEAD") {
      upstream.resume();
      return res.end();
    }
    pipeline(upstream, res, () => release());
  } catch (e) {
    release();
    if (!res.headersSent) sendJson(res, 502, { error: `Gagal mengambil file: ${e.message}` });
    else res.destroy();
  }
}

/* ---------- Router ---------- */
export function createApp() {
  return http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    const p = u.pathname;
    try {
      if (p.startsWith("/api/")) {
        cors(res);
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          return res.end();
        }

        if (p === "/api/health") {
          return sendJson(res, 200, { ok: true, name: "zippy", version: VERSION, time: Date.now(), activeDownloads });
        }
        if (p === "/api/config") {
          return sendJson(res, 200, {
            name: "Zippy",
            version: VERSION,
            mirrors: config.mirrors,
            proxyDownloads: config.proxyDownloads,
            demo: config.demo,
            platforms: PLATFORMS.map(({ id, name }) => ({ id, name, servers: registry.get(id)?.length || 0 })),
          });
        }
        if (p === "/api/status") return sendJson(res, 200, { servers: engine.status() });

        if (p === "/api/resolve" && (req.method === "POST" || req.method === "GET")) {
          if (rateLimited(req)) return sendJson(res, 429, { ok: false, error: "Terlalu banyak permintaan. Tunggu sebentar." }, { "Retry-After": "30" });
          const body = req.method === "POST" ? await readJson(req) : { url: u.searchParams.get("url"), server: u.searchParams.get("server") };
          try {
            const out = await engine.resolve(String(body.url || ""), { server: body.server ?? "auto", fresh: !!body.fresh });
            return sendJson(res, 200, out);
          } catch (e) {
            if (e instanceof EngineError) return sendJson(res, e.status, { ok: false, code: e.code, error: e.message, attempts: e.attempts });
            throw e;
          }
        }

        if (p === "/api/dl" && (req.method === "GET" || req.method === "HEAD")) {
          const payload = verifyToken(u.searchParams.get("t") || "", config.secret);
          if (!payload) return sendJson(res, 403, { error: "Token unduhan tidak valid atau kedaluwarsa. Analisis ulang link-nya." });
          return proxyDownload(req, res, payload, u.searchParams.get("inline") === "1");
        }
        return sendJson(res, 404, { error: "Endpoint tidak ditemukan" });
      }

      if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "Method tidak diizinkan" });
      return serveStatic(req, res, p);
    } catch (e) {
      const status = e.status || 500;
      if (!res.headersSent) sendJson(res, status, { ok: false, error: status === 500 ? "Kesalahan server." : e.message });
      if (status === 500) console.error("[zippy]", e);
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const server = createApp();
  server.requestTimeout = 0; // unduhan besar
  server.listen(config.port, config.host, () => {
    console.log(`Zippy v${VERSION} berjalan di http://localhost:${config.port}${config.demo ? "  [MODE DEMO]" : ""}`);
    if (config.secretIsEphemeral) console.log("! ZIPPY_SECRET belum di-set: token dibuat acak tiap start (mirror server tidak akan saling valid).");
    if (config.mirrors.length) console.log("Mirror:", config.mirrors.join(", "));
  });
}
