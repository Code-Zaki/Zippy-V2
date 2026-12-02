// Konfigurasi Zippy. Semua bisa di-override lewat environment variable.
import { randomBytes } from "node:crypto";

const env = process.env;
const num = (v, d) => (Number.isFinite(Number(v)) && v !== undefined && v !== "" ? Number(v) : d);

export const config = {
  port: num(env.PORT, 3000),
  host: env.HOST || "0.0.0.0",

  // Rahasia untuk menandatangani token download.
  // Semua instance mirror HARUS memakai ZIPPY_SECRET yang sama agar token saling valid.
  secret: env.ZIPPY_SECRET || randomBytes(32).toString("hex"),
  secretIsEphemeral: !env.ZIPPY_SECRET,

  // Mirror server: instance Zippy lain (dipisah koma). Dikirim ke frontend untuk failover.
  // contoh: MIRRORS=https://zippy2.example.com,https://zippy3.example.com
  mirrors: (env.MIRRORS || "").split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean),

  tokenTtlSec: num(env.TOKEN_TTL_SEC, 6 * 3600),
  requestTimeoutMs: num(env.REQUEST_TIMEOUT_MS, 20000),
  maxTextBytes: num(env.MAX_TEXT_BYTES, 6 * 1024 * 1024),

  // Batas
  rateLimitPerMin: num(env.RATE_LIMIT_PER_MIN, 30),
  maxConcurrentDownloads: num(env.MAX_CONCURRENT_DL, 20),
  maxDownloadBytes: num(env.MAX_DOWNLOAD_BYTES, 2 * 1024 * 1024 * 1024),

  // Cache hasil resolve
  cacheTtlMs: num(env.CACHE_TTL_MS, 5 * 60 * 1000),

  // Circuit breaker: scraper yang gagal berturut-turut dilewati sementara
  breakerFailures: num(env.BREAKER_FAILURES, 3),
  breakerCooldownMs: num(env.BREAKER_COOLDOWN_MS, 60 * 1000),

  // true = tautan unduhan dilewatkan lewat proxy server (nama file rapi, bebas CORS/hotlink)
  proxyDownloads: env.PROXY_DOWNLOADS !== "false",

  // Kunci layanan ytmp3 (Server 2 YouTube). Sama dengan yang dipakai contoh.
  ytmp3Key: env.YTMP3_KEY || "ytmp3_6ef65ed9e4361dc8865b690eea2ca4623b7fdaa9759db3b904e8fc6d0b62e31a",

  demo: env.ZIPPY_DEMO === "1",
  allowPrivateHosts: env.ALLOW_PRIVATE_HOSTS === "1", // hanya untuk test
  trustProxy: env.TRUST_PROXY === "1",
};
