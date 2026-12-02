// Lapisan HTTP Zippy: aman dari SSRF (IP privat diblokir saat DNS lookup & IP literal),
// mendukung redirect, dekompresi, batas ukuran, dan streaming.
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import zlib from "node:zlib";
import { config } from "../config.js";

export const UA = {
  chrome:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  facebookBot: "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
};

export class HttpError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export function isPrivateIp(ip) {
  if (!ip) return true;
  if (ip.startsWith("::ffff:")) ip = ip.slice(7); // IPv4-mapped IPv6
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // link-local + metadata cloud
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224 // multicast + reserved
    );
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    return l === "::" || l === "::1" || l.startsWith("fc") || l.startsWith("fd") || /^fe[89ab]/.test(l) || l.startsWith("ff");
  }
  return true;
}

// Dipakai sebagai opsi `lookup` http(s).request -> memeriksa IP SAAT koneksi (anti DNS-rebinding).
function guardedLookup(hostname, options, callback) {
  if (typeof options === "function") {
    callback = options;
    options = {};
  }
  dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return callback(err);
    const ok = addrs.filter((a) => config.allowPrivateHosts || !isPrivateIp(a.address));
    if (!ok.length) return callback(new HttpError("Host tujuan tidak diizinkan (alamat privat)."));
    if (options && options.all) return callback(null, ok);
    callback(null, ok[0].address, ok[0].family);
  });
}

export function assertPublicUrl(input) {
  let u;
  try {
    u = new URL(input);
  } catch {
    throw new HttpError("URL tidak valid.");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new HttpError("Hanya http/https yang didukung.");
  if (u.username || u.password) throw new HttpError("URL dengan kredensial tidak diizinkan.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host) throw new HttpError("URL tidak valid.");
  if (net.isIP(host) && !config.allowPrivateHosts && isPrivateIp(host)) {
    throw new HttpError("Host tujuan tidak diizinkan (alamat privat).");
  }
  if (!config.allowPrivateHosts && (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local"))) {
    throw new HttpError("Host tujuan tidak diizinkan.");
  }
  return u;
}

/** Buka satu koneksi (tanpa redirect). Mengembalikan IncomingMessage. */
export function openStream(urlStr, { method = "GET", headers = {}, body, timeout = config.requestTimeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = assertPublicUrl(urlStr);
    } catch (e) {
      return reject(e);
    }
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(
      u,
      { method, headers, lookup: guardedLookup, timeout },
      (res) => resolve(res),
    );
    req.on("timeout", () => req.destroy(new HttpError(`Timeout setelah ${Math.round(timeout / 1000)} dtk`)));
    req.on("error", (e) => reject(e instanceof HttpError ? e : new HttpError(e.message || "Koneksi gagal")));
    if (body) req.write(body);
    req.end();
  });
}

function decodeBody(res) {
  const enc = String(res.headers["content-encoding"] || "").toLowerCase();
  if (enc === "gzip" || enc === "x-gzip") return res.pipe(zlib.createGunzip());
  if (enc === "deflate") return res.pipe(zlib.createInflate());
  if (enc === "br") return res.pipe(zlib.createBrotliDecompress());
  return res;
}

function readAll(stream, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    stream.on("data", (c) => {
      size += c.length;
      if (size > maxBytes) {
        stream.destroy();
        return reject(new HttpError("Respons terlalu besar."));
      }
      chunks.push(c);
    });
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", (e) => reject(new HttpError(e.message)));
  });
}

function cookieHeaderFrom(setCookie = []) {
  return setCookie
    .map((c) => String(c).split(";")[0])
    .filter(Boolean)
    .join("; ");
}

/**
 * request(): GET/POST dengan redirect, dekompresi, dan batas ukuran.
 * Mengembalikan { status, headers, url, cookies, body(Buffer), text, json() }.
 */
export async function request(url, opts = {}) {
  const {
    method = "GET",
    headers = {},
    form,
    json,
    body,
    redirect = "follow",
    maxRedirects = 6,
    timeout = config.requestTimeoutMs,
    maxBytes = config.maxTextBytes,
  } = opts;

  const h = {
    "User-Agent": UA.chrome,
    Accept: "*/*",
    "Accept-Language": "en-US,en;q=0.9,id;q=0.8",
    "Accept-Encoding": "gzip, deflate, br",
    ...headers,
  };
  let payload = body;
  if (form !== undefined) {
    payload = new URLSearchParams(form).toString();
    h["Content-Type"] = h["Content-Type"] || "application/x-www-form-urlencoded; charset=UTF-8";
  } else if (json !== undefined) {
    payload = JSON.stringify(json);
    h["Content-Type"] = h["Content-Type"] || "application/json";
  }
  if (payload !== undefined) h["Content-Length"] = Buffer.byteLength(payload);

  let current = url;
  let curMethod = method;
  let curPayload = payload;
  const jar = [];

  for (let i = 0; i <= maxRedirects; i++) {
    const hh = { ...h };
    if (jar.length) hh.Cookie = [hh.Cookie, jar.join("; ")].filter(Boolean).join("; ");
    const res = await openStream(current, { method: curMethod, headers: hh, body: curPayload, timeout });
    const setCookie = res.headers["set-cookie"] || [];
    if (setCookie.length) jar.push(cookieHeaderFrom(setCookie));

    const loc = res.headers.location;
    if (redirect === "follow" && res.statusCode >= 300 && res.statusCode < 400 && loc) {
      res.resume();
      current = new URL(loc, current).toString();
      if (res.statusCode === 303 || ((res.statusCode === 301 || res.statusCode === 302) && curMethod === "POST")) {
        curMethod = "GET";
        curPayload = undefined;
        delete h["Content-Length"];
        delete h["Content-Type"];
      }
      continue;
    }

    const buf = await readAll(decodeBody(res), maxBytes);
    const text = buf.toString("utf8");
    return {
      status: res.statusCode,
      headers: res.headers,
      url: current,
      cookies: jar.join("; "),
      body: buf,
      text,
      json() {
        try {
          return JSON.parse(text);
        } catch {
          const t = text.trim();
          if (t.startsWith("<")) throw new HttpError("Server mengembalikan halaman HTML (diblokir / rate-limit).", res.statusCode);
          throw new HttpError("Format respons server tidak valid.", res.statusCode);
        }
      },
    };
  }
  throw new HttpError("Terlalu banyak redirect.");
}

/** Objek http yang di-inject ke provider (agar mudah di-mock saat test). */
export const defaultHttp = {
  request,
  async get(url, opts) {
    return request(url, { ...opts, method: "GET" });
  },
  async post(url, opts) {
    return request(url, { ...opts, method: "POST" });
  },
  /** Ikuti redirect dan kembalikan URL akhir (untuk link pendek). */
  async resolveRedirect(url, opts = {}) {
    let current = url;
    try {
      for (let i = 0; i < 6; i++) {
        const res = await openStream(current, {
          headers: { "User-Agent": UA.chrome, Accept: "text/html,*/*", ...(opts.headers || {}) },
          timeout: opts.timeout || 10000,
        });
        const loc = res.headers.location;
        res.destroy(); // hanya butuh header
        if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
          current = new URL(loc, current).toString();
          continue;
        }
        break;
      }
    } catch {
      /* gagal resolve -> pakai URL asli */
    }
    return current;
  },
};
