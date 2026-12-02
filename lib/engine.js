// Engine "dual scraper": setiap platform punya 2 server scraper (Server 1 & Server 2).
//  - mode auto  : coba Server 1, jika gagal otomatis fallback ke Server 2
//  - mode 1 / 2 : paksa satu server
//  - circuit breaker: server yang gagal beruntun dilewati sementara
//  - cache hasil sebentar agar tidak membebani scraper pihak ketiga
import { config as defaultConfig } from "../config.js";
import { defaultHttp } from "./net.js";
import { detectPlatform } from "./platforms.js";
import { extractUrl, extFromUrl, kindFromExt, qualityRank, sanitizeFilename, signToken, withTimeout } from "./util.js";

export class EngineError extends Error {
  constructor(message, { code = "SCRAPE_FAILED", attempts = [], status = 502 } = {}) {
    super(message);
    this.name = "EngineError";
    this.code = code;
    this.attempts = attempts;
    this.status = status;
  }
}

const KIND_ORDER = { video: 0, audio: 1, image: 2, file: 3 };

export function createEngine({ registry, http = defaultHttp, config = defaultConfig, now = () => Date.now() } = {}) {
  const breaker = new Map(); // providerId -> { fails, until }
  const cache = new Map(); // key -> { at, value }
  const inflight = new Map(); // key -> Promise

  function isOpen(id) {
    const b = breaker.get(id);
    return !!b && b.until > now();
  }
  function recordFail(id) {
    const b = breaker.get(id) || { fails: 0, until: 0 };
    b.fails += 1;
    if (b.fails >= config.breakerFailures) b.until = now() + config.breakerCooldownMs;
    breaker.set(id, b);
  }
  function recordOk(id) {
    breaker.delete(id);
  }

  function pickProviders(list, server) {
    if (server === 1 || server === 2) {
      const p = list[server - 1];
      if (!p) throw new EngineError(`Server ${server} tidak tersedia untuk platform ini.`, { code: "NO_SERVER", status: 400 });
      return [{ provider: p, index: server - 1 }];
    }
    const all = list.map((provider, index) => ({ provider, index }));
    const healthy = all.filter((x) => !isOpen(x.provider.id));
    return healthy.length ? healthy : all; // semua sedang cooldown -> coba semua
  }

  function normalizeItems(items, platform, title, sourceUrl) {
    const seen = new Set();
    const out = [];
    for (const raw of items || []) {
      if (!raw || typeof raw.url !== "string" || !/^https?:\/\//i.test(raw.url)) continue;
      if (seen.has(raw.url)) continue;
      seen.add(raw.url);
      const ext = (raw.ext || extFromUrl(raw.url) || (raw.kind === "audio" ? "mp3" : raw.kind === "image" ? "jpg" : "mp4")).toLowerCase();
      const kind = raw.kind || kindFromExt(ext, "video");
      out.push({
        kind,
        label: raw.label || (kind === "image" ? "Foto" : kind === "audio" ? "Audio" : "Video"),
        quality: raw.quality || "",
        ext,
        mirror: !!raw.mirror,
        size: raw.size || null,
        url: raw.url,
        headers: raw.headers || null,
      });
    }
    out.sort(
      (a, b) =>
        (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) ||
        Number(a.mirror) - Number(b.mirror) ||
        qualityRank(b.quality || b.label) - qualityRank(a.quality || a.label),
    );
    let imgN = 0;
    return out.map((it, i) => {
      const suffix = it.kind === "image" ? `_${String(++imgN).padStart(2, "0")}` : it.quality ? `_${it.quality}` : "";
      const filename = `${sanitizeFilename(`${platform.name} - ${title || "media"}`, 90)}${suffix ? sanitizeFilename(suffix, 20) : ""}.${it.ext}`;
      const token = signToken(
        { u: it.url, n: filename, h: it.headers || undefined, e: Math.floor(now() / 1000) + config.tokenTtlSec },
        config.secret,
      );
      return {
        id: i,
        kind: it.kind,
        label: it.label,
        quality: it.quality,
        ext: it.ext,
        mirror: it.mirror,
        size: it.size,
        filename,
        dl: `/api/dl?t=${token}`,
        direct: it.headers ? null : it.url,
      };
    });
  }

  async function runOnce(input, platform, providers, server) {
    const attempts = [];
    for (const { provider, index } of providers) {
      const t0 = now();
      try {
        const res = await withTimeout(provider.run(input, { http, config, platform }), provider.timeoutMs || 45000, provider.name);
        if (!res || !Array.isArray(res.items) || !res.items.length) throw new Error("Tidak ada tautan media yang ditemukan.");
        const items = normalizeItems(res.items, platform, res.title, input);
        if (!items.length) throw new Error("Tidak ada tautan media yang valid.");
        recordOk(provider.id);
        attempts.push({ server: index + 1, name: provider.name, ok: true, ms: now() - t0 });
        const title = String(res.title || "").replace(/\s+/g, " ").trim().slice(0, 140) || `${platform.name} media`;
        return {
          ok: true,
          platform: { id: platform.id, name: platform.name },
          title,
          author: res.author || "",
          thumbnail: res.thumbnail || "",
          duration: res.duration || null,
          items,
          server: {
            id: provider.id,
            index: index + 1,
            name: provider.name,
            total: registry.get(platform.id)?.length || 1,
            fellBack: attempts.length > 1,
            forced: server === 1 || server === 2,
          },
          attempts,
          sourceUrl: input,
        };
      } catch (e) {
        recordFail(provider.id);
        attempts.push({ server: index + 1, name: provider.name, ok: false, ms: now() - t0, error: String(e.message || e).slice(0, 240) });
      }
    }
    const last = attempts[attempts.length - 1];
    throw new EngineError(
      attempts.length > 1
        ? `Semua server gagal. Terakhir: ${last.error}`
        : `Server ${last.server} (${last.name}) gagal: ${last.error}`,
      { attempts },
    );
  }

  async function resolve(rawInput, { server = "auto", fresh = false } = {}) {
    const input = extractUrl(rawInput);
    if (!input) throw new EngineError("Tempel link media yang valid (diawali http:// atau https://).", { code: "BAD_URL", status: 400 });
    const platform = detectPlatform(input, { demo: config.demo });
    if (!platform) throw new EngineError("Link tidak valid.", { code: "BAD_URL", status: 400 });
    const list = registry.get(platform.id);
    if (!list || !list.length) throw new EngineError(`Platform ${platform.name} belum didukung.`, { code: "UNSUPPORTED", status: 400 });

    const srv = server === 1 || server === "1" ? 1 : server === 2 || server === "2" ? 2 : "auto";
    const key = `${platform.id}|${srv}|${input}`;

    if (!fresh) {
      const hit = cache.get(key);
      if (hit && now() - hit.at < config.cacheTtlMs) return { ...hit.value, cached: true };
    }
    if (inflight.has(key)) return inflight.get(key);

    const p = (async () => {
      const providers = pickProviders(list, srv);
      const value = await runOnce(input, platform, providers, srv);
      cache.set(key, { at: now(), value });
      if (cache.size > 300) cache.delete(cache.keys().next().value);
      return value;
    })().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  function status() {
    const out = {};
    for (const [pid, list] of registry) {
      out[pid] = list.map((p, i) => ({ server: i + 1, id: p.id, name: p.name, open: isOpen(p.id) }));
    }
    return out;
  }

  return { resolve, status, _breaker: breaker, _cache: cache };
}
