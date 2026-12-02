// Klien API dengan failover mirror server.
// Urutan basis: server utama (origin) -> mirror dari server -> mirror buatan pengguna.
// Token unduhan ditandatangani dengan ZIPPY_SECRET bersama, sehingga valid di semua mirror.
import { settings } from "./store.js";

let serverMirrors = [];
let health = new Map(); // base -> { ok, ms }
let preferred = ""; // base terakhir yang berhasil

export const ORIGIN = ""; // "" = relatif ke origin saat ini

export function setServerMirrors(list) {
  serverMirrors = (list || []).map(normBase).filter(Boolean);
}
export function normBase(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" && x.protocol !== "http:") return "";
    return x.origin;
  } catch {
    return "";
  }
}
export function allBases() {
  const set = new Set([ORIGIN]);
  for (const m of [...serverMirrors, ...(settings.data.mirrors || []).map(normBase)]) if (m && m !== location.origin) set.add(m);
  return [...set];
}
export function baseLabel(b) {
  return b === ORIGIN ? location.host : new URL(b).host;
}
function ordered() {
  const bases = allBases();
  // basis yang terakhir sukses dulu; yang diketahui mati ditaruh belakang
  return bases.sort((a, b) => {
    const score = (x) => (x === preferred ? 0 : health.get(x)?.ok === false ? 2 : 1);
    return score(a) - score(b);
  });
}

async function fetchJson(base, path, init, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(base + path, { ...init, signal: ctrl.signal });
    let data = null;
    try {
      data = await r.json();
    } catch {}
    return { status: r.status, data };
  } finally {
    clearTimeout(timer);
  }
}

/** Analisis link. Mengembalikan { result, base } atau melempar Error dengan .attempts. */
export async function resolve(url, { server = "auto", fresh = false } = {}) {
  let lastErr = null;
  for (const base of ordered()) {
    try {
      const { status, data } = await fetchJson(
        base,
        "/api/resolve",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, server, fresh }) },
        100000,
      );
      if (status === 200 && data?.ok) {
        preferred = base;
        health.set(base, { ok: true, ms: health.get(base)?.ms });
        return { result: data, base };
      }
      const err = new Error(data?.error || `HTTP ${status}`);
      err.attempts = data?.attempts || [];
      err.code = data?.code;
      // kesalahan input (400) -> jangan coba mirror lain
      if (status === 400) throw Object.assign(err, { final: true });
      lastErr = err;
      if (status >= 500 && status !== 502) health.set(base, { ok: false });
    } catch (e) {
      if (e.final) throw e;
      lastErr = e.name === "AbortError" ? new Error("Server tidak merespons (timeout).") : e;
      lastErr.network = !lastErr.attempts;
      health.set(base, { ok: false });
    }
  }
  throw lastErr || new Error("Tidak ada server yang bisa dihubungi.");
}

export function absolute(base, dl) {
  return base + dl;
}

/**
 * Periksa dulu bahwa unduhan akan berhasil (Range 0-0). Jika server utama gagal,
 * coba mirror dengan token yang sama. Mengembalikan URL absolut yang siap diunduh.
 */
export async function probeDownload(dl, { inline = false } = {}) {
  const errors = [];
  for (const base of ordered()) {
    const url = base + dl + (inline ? "&inline=1" : "");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const r = await fetch(url, { headers: { Range: "bytes=0-0" }, signal: ctrl.signal });
      if (r.ok) {
        ctrl.abort();
        return { url, base };
      }
      let msg = `HTTP ${r.status}`;
      try {
        msg = (await r.json()).error || msg;
      } catch {}
      errors.push(msg);
      if (r.status === 403) break; // token tidak valid di semua mirror
    } catch (e) {
      if (e.name !== "AbortError" || !ctrl.signal.aborted) errors.push(e.message);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(errors[0] || "Server tidak terjangkau");
}

export async function loadConfig() {
  try {
    const { data } = await fetchJson(ORIGIN, "/api/config", {}, 8000);
    if (data) setServerMirrors(data.mirrors);
    return data;
  } catch {
    return null;
  }
}

/** Ping /api/health tiap basis; hasilnya dipakai urutan failover & tampilan pengaturan. */
export async function checkHealth() {
  const bases = allBases();
  await Promise.all(
    bases.map(async (b) => {
      const t0 = performance.now();
      try {
        const { status, data } = await fetchJson(b, "/api/health", {}, 6000);
        health.set(b, status === 200 && data?.ok ? { ok: true, ms: Math.round(performance.now() - t0) } : { ok: false });
      } catch {
        health.set(b, { ok: false });
      }
    }),
  );
  return bases.map((b) => ({ base: b, builtin: serverMirrors.includes(b), ...(health.get(b) || {}) }));
}
export function activeBase() {
  return preferred || ORIGIN;
}
