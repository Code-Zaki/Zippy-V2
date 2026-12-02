// Rendering komponen UI (DOM aman: semua teks dinamis di-escape).
import { icon, platformIcon } from "./icons.js";
import { t } from "./i18n.js";
import { settings } from "./store.js";
import { activeBase, absolute, baseLabel, probeDownload } from "./api.js";

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function safeImg(u) {
  return typeof u === "string" && (/^https?:\/\//i.test(u) || /^data:image\/(png|jpe?g|webp|gif|svg\+xml)/i.test(u)) ? u : "";
}

export function injectIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((el) => {
    if (!el.dataset.done) {
      el.innerHTML = icon(el.dataset.icon, +(el.dataset.size || 22));
      el.dataset.done = "1";
    }
  });
}

export function toast(msg, type = "") {
  const box = document.getElementById("toasts");
  const el = document.createElement("div");
  el.className = "toast " + type;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), type === "err" ? 5200 : 2600);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function triggerDownload(url, filename) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || "";
  a.rel = "noopener";
  a.target = "_self";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Unduh satu item: cek dulu (Range 0-0) agar error tampil sebagai toast & failover ke mirror. */
export async function downloadItem(item, btn) {
  const label = btn?.querySelector("[data-l]");
  const old = label?.textContent;
  if (btn) btn.disabled = true;
  if (label) label.textContent = "…";
  try {
    if (!settings.data.proxy && item.direct) {
      window.open(item.direct, "_blank", "noopener");
    } else {
      const { url, base } = await probeDownload(item.dl);
      if (base !== "") toast(t("dl.viaMirror", { host: baseLabel(base) }));
      triggerDownload(url, item.filename);
    }
    toast(t("dl.started"));
    return true;
  } catch (e) {
    toast(t("dl.failed", { msg: e.message }), "err");
    return false;
  } finally {
    if (btn) btn.disabled = false;
    if (label) label.textContent = old;
  }
}

const KIND_ICON = { video: "film", audio: "music", image: "image", file: "download" };

function optLabel(it) {
  const q = it.quality && !it.label.includes(it.quality) ? ` · ${it.quality}` : "";
  return `${it.label}${q}`;
}

function previewSrc(it) {
  return settings.data.proxy || !it.direct ? null : it.direct;
}

async function startPreview(box, it) {
  try {
    const src = previewSrc(it) || (await probeDownload(it.dl, { inline: true })).url;
    box.innerHTML = "";
    box.classList.remove("noimg");
    let el;
    if (it.kind === "video") {
      el = document.createElement("video");
      Object.assign(el, { controls: true, autoplay: true, playsInline: true, src });
    } else if (it.kind === "audio") {
      el = document.createElement("audio");
      Object.assign(el, { controls: true, autoplay: true, src });
    } else {
      el = document.createElement("img");
      Object.assign(el, { src, alt: "" });
    }
    el.addEventListener("error", () => toast(t("dl.failed", { msg: "preview" }), "err"), { once: true });
    box.appendChild(el);
  } catch (e) {
    toast(t("dl.failed", { msg: e.message }), "err");
  }
}

/**
 * Kartu hasil.
 * ctx: { base, onServer(n) }  — onServer dipanggil saat pengguna menekan "Coba server lain"
 */
export function renderResult(res, ctx = {}) {
  const card = document.createElement("article");
  card.className = "res";
  const thumb = safeImg(res.thumbnail);
  const videos = res.items.filter((i) => i.kind === "video");
  const audios = res.items.filter((i) => i.kind === "audio");
  const images = res.items.filter((i) => i.kind === "image");
  const files = res.items.filter((i) => i.kind === "file");
  const firstPlayable = videos[0] || audios[0];

  const media = document.createElement("div");
  media.className = "res-media" + (thumb ? "" : " noimg");
  if (thumb) {
    const img = document.createElement("img");
    img.src = thumb;
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.loading = "lazy";
    img.addEventListener("error", () => {
      img.remove();
      media.classList.add("noimg");
      if (!media.querySelector(".play")) media.insertAdjacentHTML("afterbegin", platformIcon(res.platform.id, 40));
    });
    media.appendChild(img);
  } else {
    media.innerHTML = platformIcon(res.platform.id, 40);
  }
  if (firstPlayable) {
    const play = document.createElement("button");
    play.type = "button";
    play.className = "play";
    play.setAttribute("aria-label", t("btn.preview"));
    play.innerHTML = `<span>${icon("play", 30)}</span>`;
    play.addEventListener("click", () => startPreview(media, firstPlayable));
    media.appendChild(play);
  }
  card.appendChild(media);

  // ----- Body -----
  const s = res.server;
  const viaText = s.forced ? t("result.forced") : s.fellBack ? t("result.fallback", { n: s.index }) : t("result.via", { n: s.index, name: s.name });
  const badges = [
    `<span class="badge">${platformIcon(res.platform.id, 14)} ${esc(res.platform.name)}</span>`,
    `<span class="badge ${s.fellBack ? "warn" : "ok"}">${icon("server", 14)} ${esc(viaText)}</span>`,
  ];
  if (!s.fellBack && !s.forced) {
    /* via text sudah memuat nama server */
  }
  if (res.cached) badges.push(`<span class="badge">${esc(t("result.cached"))}</span>`);
  if (ctx.base && ctx.base !== "") badges.push(`<span class="badge warn">${icon("globe", 14)} ${esc(t("result.mirrorApi", { host: baseLabel(ctx.base) }))}</span>`);

  const body = document.createElement("div");
  body.className = "res-body";
  body.innerHTML = `<h3 class="res-title" title="${esc(res.title)}">${esc(res.title)}</h3>
    <div class="meta">${res.author ? `<span>${esc(res.author)}</span>` : ""}${badges.join("")}</div>`;
  card.appendChild(body);

  const groups = document.createElement("div");
  groups.className = "res-body";
  const addGroup = (kind, list, title) => {
    if (!list.length) return;
    const h = document.createElement("div");
    h.className = "group-h";
    h.innerHTML = `${icon(KIND_ICON[kind], 14)} <span>${esc(title)}${kind === "image" ? ` (${list.length})` : ""}</span>`;
    if (kind === "image" && list.length > 1) {
      const all = document.createElement("button");
      all.type = "button";
      all.className = "btn small";
      all.innerHTML = `${icon("download", 16)}<span data-l>${esc(t("btn.downloadAll"))}</span>`;
      all.addEventListener("click", async () => {
        toast(t("dl.all", { n: list.length }));
        all.disabled = true;
        for (const it of list) {
          await downloadItem(it);
          await sleep(650);
        }
        all.disabled = false;
      });
      h.appendChild(all);
    }
    groups.appendChild(h);

    if (kind === "image") {
      const grid = document.createElement("div");
      grid.className = "photos";
      list.forEach((it) => {
        const cell = document.createElement("div");
        cell.className = "photo";
        const img = document.createElement("img");
        img.loading = "lazy";
        img.alt = "";
        img.referrerPolicy = "no-referrer";
        img.src = previewSrc(it) || absolute(activeBase(), it.dl) + "&inline=1";
        cell.appendChild(img);
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn small";
        b.setAttribute("aria-label", t("btn.download"));
        b.innerHTML = `${icon("download", 16)}`;
        b.addEventListener("click", () => downloadItem(it, b));
        cell.appendChild(b);
        grid.appendChild(cell);
      });
      groups.appendChild(grid);
      return;
    }
    list.forEach((it) => {
      const row = document.createElement("div");
      row.className = "opt";
      row.innerHTML = `<div class="opt-info"><div class="opt-name">${esc(optLabel(it))}${it.mirror ? ` <span class="badge">${esc(t("result.mirror"))}</span>` : ""}</div>
        <div class="opt-sub">.${esc(it.ext)}</div></div>`;
      if (it.kind === "video" || it.kind === "audio") {
        const pv = document.createElement("button");
        pv.type = "button";
        pv.className = "btn prev";
        pv.setAttribute("aria-label", t("btn.preview"));
        pv.innerHTML = icon("play", 18);
        pv.addEventListener("click", () => {
          media.scrollIntoView({ behavior: "smooth", block: "nearest" });
          startPreview(media, it);
        });
        row.appendChild(pv);
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn primary";
      b.innerHTML = `${icon("download", 18)}<span data-l>${esc(t("btn.download"))}</span>`;
      b.addEventListener("click", () => downloadItem(it, b));
      row.appendChild(b);
      groups.appendChild(row);
    });
  };
  addGroup("video", videos, t("result.video"));
  addGroup("audio", audios, t("result.audio"));
  addGroup("image", images, t("result.image"));
  addGroup("file", files, t("result.file"));
  card.appendChild(groups);

  // ----- Footer -----
  const foot = document.createElement("div");
  foot.className = "res-foot";
  if (s.total > 1 && ctx.onServer) {
    const other = s.index === 1 ? 2 : 1;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn small";
    b.innerHTML = `${icon("refresh", 16)}<span>${esc(t("btn.otherServer"))} (${other})</span>`;
    b.addEventListener("click", () => ctx.onServer(other));
    foot.appendChild(b);
  }
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "btn small";
  copy.innerHTML = `${icon("copy", 16)}<span>${esc(t("btn.copy"))}</span>`;
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(res.sourceUrl);
      toast(t("toast.copied"));
    } catch {}
  });
  foot.appendChild(copy);
  card.appendChild(foot);

  if (res.attempts?.length > 1) card.appendChild(renderAttempts(res.attempts));
  return card;
}

function renderAttempts(attempts) {
  const d = document.createElement("details");
  d.className = "attempts";
  d.innerHTML = `<summary>${esc(t("result.attempts"))}</summary><ol>${attempts
    .map(
      (a) =>
        `<li class="${a.ok ? "good" : "bad"}">Server ${a.server} · ${esc(a.name)} — ${a.ok ? esc(t("result.ok")) : esc(t("result.fail")) + ": " + esc(a.error || "")} <span class="muted">(${(a.ms / 1000).toFixed(1)}s)</span></li>`,
    )
    .join("")}</ol>`;
  return d;
}

export function renderError(url, err, { onRetry } = {}) {
  const card = document.createElement("article");
  card.className = "res error";
  const msg = err.network ? t("err.network") : err.message;
  card.innerHTML = `<div class="res-body"><h3 class="res-title">${icon("warn", 18)} ${esc(t("err.title"))}</h3>
    <p class="err-msg">${esc(msg)}</p><div class="res-url">${esc(url)}</div></div>`;
  if (err.attempts?.length) card.appendChild(renderAttempts(err.attempts));
  if (onRetry) {
    const foot = document.createElement("div");
    foot.className = "res-foot";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn small";
    b.innerHTML = `${icon("refresh", 16)}<span>${esc(t("btn.retry"))}</span>`;
    b.addEventListener("click", () => onRetry(1));
    foot.appendChild(b);
    if (err.attempts?.length === 1 || err.attempts?.length === 2) {
      /* tombol server manual tersedia lewat pemilih server di atas */
    }
    card.appendChild(foot);
  }
  return card;
}

export function renderHistory(listEl, items, { onOpen, onRemove }) {
  listEl.innerHTML = "";
  if (!items.length) {
    listEl.innerHTML = `<div class="empty">${esc(t("history.empty"))}</div>`;
    return;
  }
  for (const h of items) {
    const row = document.createElement("div");
    row.className = "h-item";
    const th = safeImg(h.thumbnail);
    row.innerHTML = `<div class="h-thumb">${th ? `<img src="${esc(th)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : platformIcon(h.platform, 22)}</div>
      <div class="h-main"><div class="h-title" title="${esc(h.title)}">${esc(h.title)}</div>
      <div class="h-sub">${platformIcon(h.platform, 12)} ${esc(h.platformName || "")} · ${esc(new Date(h.at).toLocaleString())}</div></div>`;
    const open = document.createElement("button");
    open.type = "button";
    open.className = "btn small";
    open.textContent = t("history.open");
    open.addEventListener("click", () => onOpen(h));
    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-btn";
    del.setAttribute("aria-label", t("settings.mirrorRemove"));
    del.innerHTML = icon("trash", 18);
    del.addEventListener("click", () => onRemove(h));
    row.append(open, del);
    listEl.appendChild(row);
  }
}
