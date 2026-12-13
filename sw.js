// The "service worker": a small helper the browser keeps next to PDF Glue once you've visited the
// website. It saves a copy of every file the app needs, so the app opens and works with no internet,
// and it lets "Share → PDF Glue" on Android hand files to the app.
// It only runs on the website (https://...), never in the single-file version.
//
// How updates work: VERSION below changes whenever any app file changes (build.py works it out).
// The browser notices the change, quietly downloads the new copies in the background, and the page
// shows "A new version is ready · Reload". Until you reload, you keep using the old copies, all from
// the same version, so old and new files never get mixed.

// ---- build.py writes the lines below. Don't edit them by hand: run  python3 build.py  ----
const VERSION = "0b242d8ed261";
const FILES = [
  "./",
  "manifest.webmanifest",
  "css/style.css",
  "js/adding.js",
  "js/app.js",
  "js/editor.js",
  "js/edits.js",
  "js/files.js",
  "js/images.js",
  "js/list.js",
  "js/main.js",
  "js/outputs.js",
  "js/pages.js",
  "js/pdf-options.js",
  "js/pdfs.js",
  "js/results.js",
  "js/scan.js",
  "js/settings.js",
  "js/signature.js",
  "js/state.js",
  "js/tiles.js",
  "js/undo.js",
  "lib/fflate.min.js",
  "lib/pdf-lib.min.js",
  "lib/pdfjs/pdf.min.mjs",
  "lib/pdfjs/pdf.worker.min.mjs",
  "lib/pdfjs/wasm/jbig2.wasm",
  "lib/pdfjs/wasm/openjpeg.wasm",
  "lib/pdfjs/standard_fonts/FoxitDingbats.pfb",
  "lib/pdfjs/standard_fonts/FoxitSymbol.pfb",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
];
// ---- end of the lines build.py writes ----

const CACHE = "pdf-glue-app-" + VERSION;   // the saved copies for this version
const SHARE_CACHE = "pdf-glue-shared";     // files shared from another app, waiting for the page
const HOME = new URL("./", self.location).href; // the app's main page, e.g. https://pdf-glue.netlify.app/

// 1. Installing: save a copy of every app file. ("reload" means: get fresh copies, not old ones the
// browser kept.) If any file fails to download, this version isn't installed and the old one stays.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" }))))
  );
});

// 2. Taking over: throw away the copies from older versions, and start looking after open pages
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith("pdf-glue-app-") && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

// The page sends "skip-waiting" when you click Reload on the "new version" note
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "skip-waiting") self.skipWaiting();
});

// 3. Every time the page asks for a file: answer from the saved copies first, and only use the
// internet for things that aren't saved (like files from other websites).
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // other websites: the browser handles those itself

  // Files shared from another app (Android "Share → PDF Glue") arrive here
  if (request.method === "POST" && url.href.split("?")[0] === HOME + "share-target") {
    event.respondWith(receiveSharedFiles(request));
    return;
  }
  if (request.method !== "GET") return;
  event.respondWith(savedCopyOrInternet(request, url));
});

async function savedCopyOrInternet(request, url) {
  const address = url.href.split(/[?#]/)[0]; // the address without "?..." on the end
  // The main page can be asked for as ".../" or ".../index.html", with or without "?something"
  const key = address === HOME || address === HOME + "index.html" ? HOME : address;
  const saved = await caches.match(key, { cacheName: CACHE });
  if (saved) return saved;
  return fetch(request); // not saved: use the internet (fails, as normal, when you're offline)
}

// Keep the shared files for a moment, then open the app, which picks them up (see js/app.js).
// "303" tells the browser to open the page normally instead of sending the files again.
async function receiveSharedFiles(request) {
  let count = 0;
  try {
    const form = await request.formData();
    const files = form.getAll("files").filter((file) => typeof file !== "string");
    const cache = await caches.open(SHARE_CACHE);
    for (const old of await cache.keys()) await cache.delete(old); // forget anything left from last time
    for (const file of files) {
      await cache.put(HOME + "shared-file/" + count, new Response(file, {
        headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
      }));
      count++;
    }
  } catch (error) {
    count = 0; // the page will say that nothing arrived
  }
  return Response.redirect(HOME + "?shared=" + count, 303);
}
