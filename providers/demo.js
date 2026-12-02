// Provider DEMO (hanya aktif jika ZIPPY_DEMO=1): untuk mencoba UI tanpa internet.
//   https://demo.zippy.local/video   -> Server 1 sukses
//   https://demo.zippy.local/fail1   -> Server 1 gagal, otomatis fallback ke Server 2
//   https://demo.zippy.local/photos  -> galeri foto
//   https://demo.zippy.local/fail    -> semua server gagal
const svg = (c1, c2, label) =>
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><text x="320" y="200" font-family="sans-serif" font-size="56" font-weight="700" text-anchor="middle" fill="#fff">${label}</text></svg>`,
  );

const FILE = (name) => `http://demo.zippy.local/file/${name}`;

function build(path, server) {
  if (path.startsWith("/fail1") && server === 1) throw new Error("Server 1 demo sengaja gagal (HTTP 429).");
  if (path.startsWith("/fail") && !path.startsWith("/fail1")) throw new Error(`Server ${server} demo sengaja gagal.`);
  if (path.startsWith("/photos")) {
    return {
      title: "Galeri foto demo (3 foto)",
      author: "@zippy.demo",
      thumbnail: svg("#c2410c", "#7c2d12", "Foto 1"),
      items: [1, 2, 3].map((n) => ({ kind: "image", label: "Foto", ext: "png", url: FILE(`photo${n}.png`) })),
    };
  }
  return {
    title: "Video demo Zippy — contoh hasil unduhan",
    author: "@zippy.demo",
    thumbnail: svg("#1d4ed8", "#0f172a", "Zippy"),
    items: [
      { kind: "video", label: "MP4 HD", quality: "720p", ext: "mp4", url: FILE("sample.mp4") },
      { kind: "video", label: "MP4 SD", quality: "360p", ext: "mp4", url: FILE("sample-sd.mp4"), mirror: true },
      { kind: "audio", label: "MP3", quality: "128kbps", ext: "wav", url: FILE("sample.wav") },
    ],
  };
}

export const demoProviders = [1, 2].map((server) => ({
  id: `demo-${server}`,
  name: `Demo Server ${server}`,
  async run(input) {
    await new Promise((r) => setTimeout(r, 350));
    return build(new URL(input).pathname, server);
  },
}));
