import test from "node:test";
import assert from "node:assert/strict";
import { createEngine, EngineError } from "../lib/engine.js";
import { detectPlatform } from "../lib/platforms.js";
import { isPrivateIp, assertPublicUrl } from "../lib/net.js";
import { signToken, verifyToken, extractUrl } from "../lib/util.js";
import { parseTikDownloader, parseTikTokIO } from "../providers/tiktok.js";
import { parseFx, parseVx } from "../providers/twitter.js";
import { parseOg, scanPage, isDirectMedia } from "../providers/generic.js";
import { parseRedditJson } from "../providers/reddit.js";
import { parseFbPage } from "../providers/facebook.js";
import { igShortcode } from "../providers/instagram.js";
import { ytId } from "../providers/youtube.js";

const cfg = { secret: "s", tokenTtlSec: 60, cacheTtlMs: 1000, breakerFailures: 2, breakerCooldownMs: 1000, demo: false };
const ok = (title = "T") => ({ title, items: [{ kind: "video", url: "https://cdn.x/a.mp4", quality: "720p" }] });

test("deteksi platform", () => {
  assert.equal(detectPlatform("https://vm.tiktok.com/abc").id, "tiktok");
  assert.equal(detectPlatform("https://x.com/a/status/1").id, "twitter");
  assert.equal(detectPlatform("https://youtu.be/dQw4w9WgXcQ").id, "youtube");
  assert.equal(detectPlatform("https://example.com/x").id, "generic");
});

test("engine: fallback Server 1 -> Server 2", async () => {
  const reg = new Map([["generic", [{ id: "a", name: "A", run: async () => { throw new Error("boom"); } }, { id: "b", name: "B", run: async () => ok() }]]]);
  const r = await createEngine({ registry: reg, config: cfg }).resolve("https://example.com/p");
  assert.equal(r.server.index, 2);
  assert.equal(r.server.fellBack, true);
  assert.equal(r.attempts.length, 2);
  assert.match(r.items[0].dl, /^\/api\/dl\?t=/);
});

test("engine: server dipaksa & semua gagal", async () => {
  const bad = (id) => ({ id, name: id, run: async () => { throw new Error("x"); } });
  const reg = new Map([["generic", [bad("a"), { id: "b", name: "B", run: async () => ok() }]]]);
  const e = createEngine({ registry: reg, config: cfg });
  await assert.rejects(e.resolve("https://example.com/p", { server: 1 }), EngineError);
  assert.equal((await e.resolve("https://example.com/p", { server: 2 })).server.forced, true);
  const e2 = createEngine({ registry: new Map([["generic", [bad("a"), bad("b")]]]), config: cfg });
  await assert.rejects(e2.resolve("https://example.com/q"), /Semua server gagal/);
});

test("engine: circuit breaker & cache", async () => {
  let n1 = 0, n2 = 0;
  const reg = new Map([["generic", [{ id: "a", name: "A", run: async () => { n1++; throw new Error("x"); } }, { id: "b", name: "B", run: async () => { n2++; return ok(); } }]]]);
  const e = createEngine({ registry: reg, config: cfg });
  await e.resolve("https://example.com/1");
  await e.resolve("https://example.com/2"); // a gagal 2x -> breaker terbuka
  await e.resolve("https://example.com/3");
  assert.equal(n1, 2);
  const c = await e.resolve("https://example.com/3");
  assert.equal(c.cached, true);
  assert.equal(n2, 3);
});

test("input tidak valid", async () => {
  const e = createEngine({ registry: new Map(), config: cfg });
  await assert.rejects(e.resolve("halo"), /link media/);
});

test("token bertanda tangan", () => {
  const t = signToken({ u: "https://a/b", e: Math.floor(Date.now() / 1000) + 10 }, "s");
  assert.equal(verifyToken(t, "s").u, "https://a/b");
  assert.equal(verifyToken(t, "lain"), null);
  assert.equal(verifyToken(t.slice(0, -2) + "xx", "s"), null);
  assert.equal(verifyToken(signToken({ u: "x", e: 1 }, "s"), "s"), null);
});

test("anti-SSRF", () => {
  for (const ip of ["127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.169.254", "172.16.0.1", "::1", "::ffff:127.0.0.1", "fd00::1"]) assert.ok(isPrivateIp(ip), ip);
  assert.ok(!isPrivateIp("8.8.8.8"));
  for (const u of ["http://127.0.0.1/", "http://localhost/", "file:///etc/passwd", "http://[::1]/", "http://user:p@a.com/"]) assert.throws(() => assertPublicUrl(u), u);
  assert.doesNotThrow(() => assertPublicUrl("https://example.com/a"));
});

test("extractUrl", () => {
  assert.equal(extractUrl("lihat ini https://vt.tiktok.com/ZS123/ keren"), "https://vt.tiktok.com/ZS123/");
  assert.equal(extractUrl("tiktok.com/@a/video/1"), "https://tiktok.com/@a/video/1");
  assert.equal(extractUrl("halo"), "");
});

test("parser TikTok (kedua server)", () => {
  const u = "https://www.tiktok.com/@bob/video/1";
  const a = parseTikDownloader(`<h3>Judul &amp; seru</h3><img src="https://t/thumb.jpg"><a href="https://v/hd.mp4" class="tik-button-dl">Download MP4 HD</a><a href="https://v/sd.mp4" class="tik-button-dl">Download MP4</a><a href="https://v/a.mp3" class="tik-button-dl">Download MP3</a>`, u);
  assert.equal(a.title, "Judul & seru");
  assert.deepEqual(a.items.map((i) => i.kind + ":" + (i.quality || "")), ["video:1080p", "video:720p", "audio:"]);
  assert.equal(a.author, "bob");
  const b = parseTikTokIO(`<h3>X</h3><a class="download-btn download-btn-blue" href="https://v/1.mp4">Download MP4 [1] (without watermark)</a><a class="download-btn download-btn-blue" href="https://v/2.mp4">Download MP4 [2] (without watermark)</a><a class="download-btn" href="https://v/w.mp4">Download watermark</a><a class="download-btn download-btn-purple" href="https://v/m.mp3">MP3</a>`, u);
  assert.equal(b.items.length, 3);
  assert.equal(b.items[1].mirror, true);
  assert.throws(() => parseTikTokIO("Please paste a valid link", u));
});

test("parser Twitter fx & vx", () => {
  const fx = parseFx({ tweet: { text: "hai https://t.co/x", author: { name: "A", screen_name: "a" }, media: { videos: [{ url: "https://v/1.mp4", height: 720, thumbnail_url: "https://t/1.jpg" }], photos: [{ url: "https://p/1.jpg" }] } } });
  assert.equal(fx.items.length, 2);
  assert.equal(fx.author, "@a");
  assert.throws(() => parseFx({ tweet: { text: "x", media: null } }));
  const vx = parseVx({ text: "t", user_name: "A", user_screen_name: "a", media_extended: [{ type: "video", url: "https://v/1.mp4", size: { height: 480 } }, { type: "image", url: "https://p/1.jpg" }] });
  assert.deepEqual(vx.items.map((i) => i.kind), ["video", "image"]);
});

test("parser generic, reddit, facebook", () => {
  const og = parseOg(`<meta property="og:title" content="Hi"><meta property="og:video" content="/v.mp4"><video><source src="//c/x.webm"></video>`, "https://e.com/p");
  assert.equal(og.items[0].url, "https://e.com/v.mp4");
  assert.equal(og.items.length, 2);
  assert.ok(scanPage(`var a="https:\\/\\/cdn.x\\/clip.mp4?x=1";`, "https://e.com").items.length === 1);
  assert.ok(isDirectMedia("https://a.com/f/x.MP3?dl=1"));
  const r = parseRedditJson([{ data: { children: [{ data: { title: "T", author: "u", secure_media: { reddit_video: { fallback_url: "https://v.redd.it/id/DASH_720.mp4?source=fallback" } } } }] } }]);
  assert.deepEqual(r.items.map((i) => i.kind), ["video", "audio"]);
  const fb = parseFbPage(`<meta property="og:title" content="V"><script>{"browser_native_hd_url":"https:\\/\\/f\\/hd.mp4?a=1\\u0026b=2","browser_native_sd_url":"https:\\/\\/f\\/sd.mp4"}</script>`);
  assert.equal(fb.items[0].url, "https://f/hd.mp4?a=1&b=2");
  assert.equal(fb.items.length, 2);
});

test("id link", () => {
  assert.equal(igShortcode("https://www.instagram.com/reel/Cabc_123/?igsh=1"), "Cabc_123");
  assert.equal(ytId("https://youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.throws(() => ytId("https://youtube.com/playlist?list=PL1"), /playlist/);
});
