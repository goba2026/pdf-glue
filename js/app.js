// PDF Glue as an installable app: working offline, the "new version" note, the Install button
// and iPhone tip, and opening files from outside the app ("Open with" and "Share").
// (All the js/ files share one set of names; index.html loads them in order.)

const updateNote = document.getElementById("updateNote");
const installNote = document.getElementById("installNote");
const iosInstallNote = document.getElementById("iosInstallNote");

// True on the website (http or https). False in the single-file version opened from a folder (file://),
// where none of the app features below can work, so they're all skipped.
const onWebsite = location.protocol === "https:" || location.protocol === "http:";

// ---------- 1. Working offline (the service worker, sw.js) ----------

// Reloads the page. (Its own name so the tests can replace it: a real reload would end the test.)
let reloadPage = () => location.reload();
let waitingVersion = null;   // a newer version that's downloaded and ready
let updateRequested = false; // true once you click Reload

function startOfflineHelper() {
  if (!onWebsite || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("sw.js").then((registration) => {
    // A new version may already be waiting from an earlier visit
    if (registration.waiting && navigator.serviceWorker.controller) showUpdateNote(registration.waiting);
    // ...or one may arrive while the page is open
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker.addEventListener("statechange", () => {
        // "controller" is the version this page is using. Without one, this is the very first install,
        // and there's nothing to update.
        if (worker.state === "installed" && navigator.serviceWorker.controller) showUpdateNote(worker);
      });
    });
    // If the page stays open for hours, look for a new version now and then
    setInterval(() => registration.update().catch(() => {}), 60 * 60 * 1000);
  }).catch(() => {
    // Couldn't start (private window, or storage turned off): the page still works, just not offline
  });

  // Once the new version has taken over, reload so every file comes from the same version
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updateRequested) reloadPage();
  });
}

function showUpdateNote(worker) {
  waitingVersion = worker;
  updateNote.hidden = false;
}

document.getElementById("updateReload").addEventListener("click", () => {
  if (!waitingVersion) return reloadPage();
  updateRequested = true;
  waitingVersion.postMessage({ type: "skip-waiting" }); // "take over now"; then controllerchange reloads
});
// "Not now": hide it for this visit. The new version is used the next time PDF Glue is opened.
document.getElementById("updateLater").addEventListener("click", () => { updateNote.hidden = true; });

// ---------- 2. The Install button, and the tip for iPhones and iPads ----------

const INSTALL_TIP_KEY = "pdfGlueInstallTipHidden"; // remembered in localStorage when you click ✕

function installTipDismissed() {
  try {
    return localStorage.getItem(INSTALL_TIP_KEY) === "yes";
  } catch (error) {
    return false;
  }
}

function dismissInstallTips() {
  installNote.hidden = true;
  iosInstallNote.hidden = true;
  try {
    localStorage.setItem(INSTALL_TIP_KEY, "yes");
  } catch (error) {
    // no storage: it just shows again next time
  }
}

// Chrome, Edge and Android say when PDF Glue can be installed. Then we show our small Install note
// (instead of the browser's own pop-up).
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  if (!installTipDismissed()) installNote.hidden = false;
});
document.getElementById("installButton").addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt(); // the browser asks "Install PDF Glue?"
  await installPrompt.userChoice;
  installPrompt = null;   // each prompt can only be used once
  installNote.hidden = true;
});
window.addEventListener("appinstalled", () => {
  installPrompt = null;
  installNote.hidden = true;
});
document.getElementById("installDismiss").addEventListener("click", dismissInstallTips);
document.getElementById("iosInstallDismiss").addEventListener("click", dismissInstallTips);

// Safari on iPhones and iPads never offers an Install button; you add the page from the Share menu.
// Is this Safari on an iPhone or iPad, not already opened from the Home Screen?
function isIosSafariInBrowser(userAgent, platform, touchPoints, standalone) {
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (platform === "MacIntel" && touchPoints > 1); // iPads say "Mac"
  const otherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|DuckDuckGo/.test(userAgent);
  return ios && /Safari\//.test(userAgent) && !otherBrowser && !standalone;
}

function showIosTipIfNeeded() {
  const standalone = navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
  if (onWebsite && !installTipDismissed() &&
      isIosSafariInBrowser(navigator.userAgent, navigator.platform, navigator.maxTouchPoints, standalone)) {
    iosInstallNote.hidden = false;
  }
}

// ---------- 3. Files from outside: "Open with → PDF Glue" and "Share → PDF Glue" ----------

// Computers (Chrome and Edge, once installed): you opened files with PDF Glue from your file manager.
// The browser hands them over as "file handles"; each one gives us the file.
async function openLaunchedFiles(launchParams) {
  const files = [];
  for (const handle of launchParams.files || []) {
    try {
      files.push(await handle.getFile());
    } catch (error) {
      // a file that's gone or can't be read is skipped
    }
  }
  if (files.length > 0) addFiles(files);
}

// Android phones: you shared files to PDF Glue from another app. The offline helper (sw.js) kept them
// in a cache called "pdf-glue-shared" and opened the page with "?shared=" on the end of its address.
const SHARE_CACHE = "pdf-glue-shared";

async function pickUpSharedFiles() {
  const params = new URLSearchParams(location.search);
  if (!params.has("shared")) return;
  history.replaceState(null, "", location.pathname); // tidy the address, so reloading doesn't add them again
  const files = [];
  try {
    const cache = await caches.open(SHARE_CACHE);
    for (const request of await cache.keys()) {
      const response = await cache.match(request);
      const name = decodeURIComponent(response.headers.get("X-File-Name") || "Shared file");
      const blob = await response.blob();
      files.push(new File([blob], name, { type: blob.type }));
      await cache.delete(request);
    }
  } catch (error) {
    // no cache here: handled below
  }
  if (files.length > 0) {
    addFiles(files);
  } else {
    setStatus("The shared files didn't arrive. Try sharing them again, or add them here with the box below.", true);
  }
}

// Start everything once the whole page (every js/ file) is ready
window.addEventListener("DOMContentLoaded", () => {
  startOfflineHelper();
  showIosTipIfNeeded();
  if ("launchQueue" in window) window.launchQueue.setConsumer(openLaunchedFiles);
  if (onWebsite) pickUpSharedFiles();
});
