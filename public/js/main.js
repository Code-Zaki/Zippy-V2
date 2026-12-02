// Zippy — boot, routing, alur analisis, pengaturan.
import { settings, history } from "./store.js";
import { t, setLang, detectLang, applyDom, getLang } from "./i18n.js";
import { injectIcons, renderResult, renderError, renderHistory, toast, esc } from "./ui.js";
import { platformIcon } from "./icons.js";
import * as api from "./api.js";

const $ = (id) => document.getElementById(id);
const FALLBACK_PLATFORMS = ["tiktok:TikTok", "instagram:Instagram", "youtube:YouTube", "twitter:X / Twitter", "facebook:Facebook", "threads:Threads", "pinterest:Pinterest", "reddit:Reddit", "bilibili:Bilibili"].map((s) => {
  const [id, name] = s.split(":");
  return { id, name, servers: 2 };
});

let batch = false;
let server = "auto";
let busy = false;
let statusTimer = 0;

/* ------------------------------------------------------------------ setup */
function applyTheme() {
  const th = settings.data.theme;
  if (th === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = th;
  const dark = th === "dark" || (th === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#161513" : "#fffbf2");
}
function applyLang() {
  setLang(settings.data.lang || detectLang());
  applyDom();
  $("goLabel").textContent = batch ? t("btn.analyzeBatch") : t("btn.analyze");
}
function setSeg(segId, value, attr = "data-v", role = "aria-pressed") {
  document.querySelectorAll(`#${segId} button`).forEach((b) => b.setAttribute(role, String(b.getAttribute(attr) === String(value))));
}
function setServer(v) {
  server = v;
  setSeg("serverSeg", v, "data-server", "aria-checked");
}

/* ----------------------------------------------------------------- routing */
const PAGES = ["home", "history", "settings"];
function route() {
  const h = location.hash.replace(/^#\/?/, "") || "home";
  const page = PAGES.includes(h) ? h : "home";
  PAGES.forEach((p) => $("page-" + p).classList.toggle("hidden", p !== page));
  if (page === "history") drawHistory();
  if (page === "settings") drawSettings();
  window.scrollTo(0, 0);
}
function go(p) {
  location.hash = p === "home" ? "#/" : "#/" + p;
}

/* ------------------------------------------------------------------ status */
function showStatus(text) {
  $("status").classList.remove("hidden");
  $("statusText").textContent = text;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => ($("statusText").textContent = t("status.workingSlow")), 9000);
}
function hideStatus() {
  clearTimeout(statusTimer);
  $("status").classList.add("hidden");
}
function setBusy(v) {
  busy = v;
  $("goBtn").disabled = v;
}

/* ----------------------------------------------------------------- analyze */
async function runOne(url, srv, mount) {
  try {
    const { result, base } = await api.resolve(url, { server: srv });
    const card = renderResult(result, {
      base,
      onServer: async (n) => {
        showStatus(t("status.working"));
        const next = document.createElement("div");
        mount.replaceWith(next);
        mount = next;
        await runOne(url, n, mount);
        hideStatus();
      },
    });
    mount.replaceWith(card);
    if (settings.data.saveHistory) history.add({ url: result.sourceUrl, title: result.title, platform: result.platform.id, platformName: result.platform.name, thumbnail: result.thumbnail });
    return true;
  } catch (e) {
    const errEl = renderError(url, e, {
      onRetry: async () => {
        const m = document.createElement("div");
        errEl.replaceWith(m);
        showStatus(t("status.working"));
        await runOne(url, server, m);
        hideStatus();
      },
    });
    mount.replaceWith(errEl);
    return false;
  }
}

function extractUrls(text) {
  const found = String(text).match(/https?:\/\/[^\s<>"']+/gi) || [];
  const lines = String(text).split(/\r?\n/).map((s) => s.trim()).filter((s) => /^[\w.-]+\.[a-z]{2,}\//i.test(s) && !/^https?:/i.test(s)).map((s) => "https://" + s);
  return [...new Set([...found, ...lines].map((u) => u.replace(/[)\].,;]+$/, "")))];
}

async function analyze(rawText) {
  if (busy) return;
  const urls = batch ? extractUrls(rawText).slice(0, 30) : extractUrls(rawText).slice(0, 1);
  if (!urls.length) {
    // beri kesempatan engine memberi pesan error yang jelas jika pengguna mengetik sesuatu
    if (!rawText.trim()) return toast(t("toast.noUrl"), "err");
    urls.push(rawText.trim());
  }
  setBusy(true);
  const results = $("results");
  results.innerHTML = "";
  try {
    for (let i = 0; i < urls.length; i++) {
      showStatus(urls.length > 1 ? t("status.batch", { n: i + 1, total: urls.length }) : t("status.working"));
      const mount = document.createElement("div");
      results.appendChild(mount);
      await runOne(urls[i], server, mount);
    }
  } finally {
    hideStatus();
    setBusy(false);
  }
}

/* ---------------------------------------------------------------- history */
function drawHistory() {
  renderHistory($("historyList"), history.list(), {
    onOpen: (h) => {
      setBatch(false);
      $("urlInput").value = h.url;
      syncClear();
      go("home");
      analyze(h.url);
    },
    onRemove: (h) => {
      history.remove(h.url);
      drawHistory();
    },
  });
}

/* --------------------------------------------------------------- settings */
async function drawMirrors(check = true) {
  const ul = $("mirrorList");
  const custom = settings.data.mirrors || [];
  const bases = api.allBases();
  const rows = bases.map((b) => ({ base: b, builtin: !custom.includes(b) && b !== "" }));
  const paint = (status) => {
    ul.innerHTML = "";
    for (const r of rows) {
      const st = status?.find((s) => s.base === r.base);
      const li = document.createElement("li");
      const host = r.base === "" ? `${location.host} (${t("settings.mirrorPrimary")})` : new URL(r.base).host + (r.builtin ? ` (${t("settings.mirrorBuiltin")})` : "");
      const state = !st ? t("mirror.checking") : st.ok ? t("mirror.online", { ms: st.ms ?? "?" }) : t("mirror.offline");
      li.innerHTML = `<span class="dot ${st ? (st.ok ? "on" : "off") : ""}"></span><span class="mirror-host">${esc(host)}</span><span class="mirror-state">${esc(state)}${r.base === api.activeBase() ? " · " + esc(t("mirror.active")) : ""}</span>`;
      if (custom.includes(r.base)) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn small";
        b.textContent = t("settings.mirrorRemove");
        b.addEventListener("click", () => {
          settings.set("mirrors", custom.filter((x) => x !== r.base));
          drawMirrors();
        });
        li.appendChild(b);
      }
      ul.appendChild(li);
    }
  };
  paint(null);
  if (check) paint(await api.checkHealth());
}

function drawSettings() {
  setSeg("themeSeg", settings.data.theme);
  setSeg("langSeg", settings.data.lang || detectLang());
  setSeg("defaultServerSeg", settings.data.server);
  $("proxyToggle").checked = !!settings.data.proxy;
  $("historyToggle").checked = !!settings.data.saveHistory;
  drawMirrors();
}

function bindSettings() {
  $("themeSeg").addEventListener("click", (e) => {
    const v = e.target.closest("button")?.dataset.v;
    if (!v) return;
    settings.set("theme", v);
    applyTheme();
    setSeg("themeSeg", v);
  });
  $("langSeg").addEventListener("click", (e) => {
    const v = e.target.closest("button")?.dataset.v;
    if (!v) return;
    settings.set("lang", v);
    applyLang();
    setSeg("langSeg", v);
    drawSettings();
    renderChips(chipsData);
  });
  $("defaultServerSeg").addEventListener("click", (e) => {
    const v = e.target.closest("button")?.dataset.v;
    if (!v) return;
    settings.set("server", v);
    setSeg("defaultServerSeg", v);
    setServer(v);
  });
  $("proxyToggle").addEventListener("change", (e) => settings.set("proxy", e.target.checked));
  $("historyToggle").addEventListener("change", (e) => settings.set("saveHistory", e.target.checked));
  $("mirrorCheck").addEventListener("click", () => drawMirrors());
  $("mirrorForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const base = api.normBase($("mirrorInput").value.trim());
    if (!base) return toast(t("settings.mirrorBad"), "err");
    const list = settings.data.mirrors || [];
    if (!list.includes(base)) settings.set("mirrors", [...list, base]);
    $("mirrorInput").value = "";
    drawMirrors();
  });
  $("historyClear").addEventListener("click", () => {
    if (confirm(t("history.confirm"))) {
      history.clear();
      drawHistory();
    }
  });
}

/* ------------------------------------------------------------------ chips */
let chipsData = FALLBACK_PLATFORMS;
function renderChips(list) {
  chipsData = list;
  $("chips").innerHTML = list
    .map((p) => `<div class="chip">${platformIcon(p.id, 16)}<span>${esc(p.name)}</span>${p.servers > 1 ? `<span class="dual" title="Dual scraper">×${p.servers}</span>` : ""}</div>`)
    .join("");
}

/* ------------------------------------------------------------------ input */
function syncClear() {
  const v = (batch ? $("batchInput") : $("urlInput")).value;
  $("clearBtn").classList.toggle("hidden", !v);
}
function setBatch(on) {
  batch = on;
  $("batchInput").classList.toggle("hidden", !on);
  $("urlInput").classList.toggle("hidden", on);
  $("field").classList.toggle("batch", on);
  $("batchToggle").setAttribute("aria-pressed", String(on));
  $("goLabel").textContent = on ? t("btn.analyzeBatch") : t("btn.analyze");
  syncClear();
}
async function paste() {
  try {
    const txt = await navigator.clipboard.readText();
    if (!txt) return;
    const el = batch ? $("batchInput") : $("urlInput");
    el.value = batch && el.value ? el.value.trimEnd() + "\n" + txt : txt;
    syncClear();
    el.focus();
  } catch {
    toast(t("toast.pasteFail"), "err");
    (batch ? $("batchInput") : $("urlInput")).focus();
  }
}

function bindHome() {
  $("form").addEventListener("submit", (e) => {
    e.preventDefault();
    analyze((batch ? $("batchInput") : $("urlInput")).value);
  });
  $("urlInput").addEventListener("input", syncClear);
  $("batchInput").addEventListener("input", syncClear);
  $("clearBtn").addEventListener("click", () => {
    $("urlInput").value = "";
    $("batchInput").value = "";
    syncClear();
    (batch ? $("batchInput") : $("urlInput")).focus();
  });
  $("batchToggle").addEventListener("click", () => setBatch(!batch));
  $("pasteBtn").addEventListener("click", paste);
  $("serverSeg").addEventListener("click", (e) => {
    const v = e.target.closest("button")?.dataset.server;
    if (v) setServer(v);
  });
  $("navSettings").addEventListener("click", () => go("settings"));
  $("navHistory").addEventListener("click", () => go("history"));
  $("brand").addEventListener("click", (e) => {
    e.preventDefault();
    go("home");
  });
}

/* ------------------------------------------------------------------- boot */
async function boot() {
  settings.load();
  applyTheme();
  applyLang();
  injectIcons();
  setServer(settings.data.server || "auto");
  renderChips(FALLBACK_PLATFORMS);
  bindHome();
  bindSettings();
  window.addEventListener("hashchange", route);
  route();

  const cfg = await api.loadConfig();
  if (cfg) {
    renderChips(cfg.platforms || FALLBACK_PLATFORMS);
    $("versionText").textContent = `Zippy v${cfg.version}`;
  }
  // ?url=... -> langsung analisis (mis. dari bookmarklet / share)
  const q = new URLSearchParams(location.search).get("url") || new URLSearchParams(location.search).get("u");
  if (q) {
    $("urlInput").value = q;
    syncClear();
    window.history.replaceState(null, "", location.pathname + location.hash);
    analyze(q);
  }
  api.checkHealth(); // pemanasan urutan failover
}
boot();
