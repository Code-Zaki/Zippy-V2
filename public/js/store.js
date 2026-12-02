// Penyimpanan lokal (aman terhadap localStorage yang diblokir).
const mem = new Map();
const ls = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return mem.get(k) ?? null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      mem.set(k, v);
    }
  },
};

const DEFAULTS = { lang: "", theme: "auto", server: "auto", proxy: true, saveHistory: true, mirrors: [] };

export const settings = {
  data: { ...DEFAULTS },
  load() {
    try {
      this.data = { ...DEFAULTS, ...JSON.parse(ls.get("zippy.settings") || "{}") };
    } catch {
      this.data = { ...DEFAULTS };
    }
    return this.data;
  },
  save() {
    ls.set("zippy.settings", JSON.stringify(this.data));
  },
  set(k, v) {
    this.data[k] = v;
    this.save();
  },
};

const MAX_HISTORY = 100;
export const history = {
  list() {
    try {
      const v = JSON.parse(ls.get("zippy.history") || "[]");
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  },
  add(entry) {
    const slim = {
      url: entry.url,
      title: entry.title,
      platform: entry.platform,
      platformName: entry.platformName,
      thumbnail: entry.thumbnail && !entry.thumbnail.startsWith("data:") ? entry.thumbnail : "",
      at: Date.now(),
    };
    const list = this.list().filter((x) => x.url !== slim.url);
    list.unshift(slim);
    ls.set("zippy.history", JSON.stringify(list.slice(0, MAX_HISTORY)));
  },
  remove(url) {
    ls.set("zippy.history", JSON.stringify(this.list().filter((x) => x.url !== url)));
  },
  clear() {
    ls.set("zippy.history", "[]");
  },
};
