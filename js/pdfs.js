// Working with PDFs: copying pages with pdf-lib, and drawing pages as pictures with pdf.js.
// (All the js/ files share one set of names; index.html loads them in order.)

// ---------- Working with PDFs ----------

// A PDF's bytes, with your signatures and form answers written in (see js/edits.js).
// EVERYTHING that reads a PDF gets its bytes from here, so the edits show up in every result.
// A PDF without edits gives its own bytes. Edited bytes are worked out once and kept
// (in info.editedBytes) until the edits change. Each call hands out a fresh copy, because
// pdf.js takes over the bytes it's given.
async function pdfBytesFor(file) {
  const info = fileInfo.get(file);
  if (!hasEdits(info.edits)) return new Uint8Array(await file.arrayBuffer());
  if (!info.editedBytes || info.editedBytes.edits !== info.edits) {
    const making = applyEdits(file, info.edits);
    info.editedBytes = { edits: info.edits, making };
    // If it failed, forget it, so the next try starts again
    making.catch(() => { if (info.editedBytes && info.editedBytes.making === making) info.editedBytes = null; });
  }
  return (await info.editedBytes.making).slice();
}

// Open a PDF file with the library, using the password if you've entered one.
// Many PDFs are "encrypted" only to stop copying or printing and open without any password.
// Those need the EMPTY password to be tried, so we always pass a password, even if it's empty.
async function openPdf(file) {
  const password = fileInfo.get(file).password; // "" until you type one
  return PDFLib.PDFDocument.load(await pdfBytesFor(file), { password });
}

// Copy the chosen pages (a list of positions) from a PDF into a new document, turning them if asked.
// rotation turns every page (the row's ↻); pageTurns adds turns for single pages (from the page view),
// like { 2: 90 }. Both go on top of the turn already saved in the page.
async function addPdfPages(doc, pdf, indexes, rotation, pageTurns = {}) {
  const pages = await doc.copyPages(pdf, indexes);
  pages.forEach((page, i) => {
    const turn = (rotation + (pageTurns[indexes[i]] || 0)) % 360;
    if (turn) page.setRotation(PDFLib.degrees((page.getRotation().angle + turn) % 360));
    doc.addPage(page);
  });
  keepFormFields(doc, pdf, pages); // so filled-in forms stay fillable (js/edits.js)
}

// Add everything from one file (all its chosen pages, or the picture on a page) to a PDF document
async function addFileToDocument(doc, file) {
  const info = fileInfo.get(file);
  if (info.kind === "image") {
    const image = await embedImage(doc, file, info.rotation);
    addImagePage(doc, image);
  } else {
    const pdf = await openPdf(file);
    const indexes = parsePageRange(info.pageRange, pdf.getPageCount());
    await addPdfPages(doc, pdf, indexes, info.rotation, info.pageTurns);
  }
}

// ---------- Turning PDF pages into pictures (pdf.js) ----------

// pdf-lib can copy and glue pages, but it can't DRAW them. pdf.js (the PDF viewer inside Firefox) can.
// It comes in two parts: the main part, and a "worker" that reads the PDF in the background so
// the page doesn't freeze. It's big, so we only load it the first time it's needed.
let pdfjsLoading = null;
function loadPdfJs() {
  if (!pdfjsLoading) {
    pdfjsLoading = (async () => {
      let mainUrl, workerUrl;
      const inlineMain = document.getElementById("inline-pdfjs");
      if (inlineMain) {
        // Single-file version: the code is stored inside this page, so turn it into a temporary "file"
        const asFile = (element) => URL.createObjectURL(new Blob([element.textContent], { type: "text/javascript" }));
        mainUrl = asFile(inlineMain);
        workerUrl = asFile(document.getElementById("inline-pdfjs-worker"));
      } else {
        // Normal version: the files are in the lib/pdfjs folder
        mainUrl = new URL("lib/pdfjs/pdf.min.mjs", location.href).href;
        workerUrl = new URL("lib/pdfjs/pdf.worker.min.mjs", location.href).href;
      }
      const pdfjs = await import(mainUrl);
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      return pdfjs;
    })();
    pdfjsLoading.catch(() => { pdfjsLoading = null; }); // if it failed, try again next time
  }
  return pdfjsLoading;
}

// pdf.js asks for a few helper files: decoders for scanned pages (JBIG2/fax and JPEG 2000 pictures)
// and the Symbol/Dingbats fonts (used for checkmarks in forms). This hands them over.
const helperFolders = { wasmUrl: "wasm/", standardFontDataUrl: "standard_fonts/" };
class HelperFiles {
  async fetch({ kind, filename }) {
    const folder = helperFolders[kind];
    if (!folder) throw new Error("Not included: " + filename);
    // Single-file version: stored inside the page as text (base64)
    const inline = [...document.querySelectorAll("script[data-helper]")].find((el) => el.dataset.helper === folder + filename);
    if (inline) return Uint8Array.from(atob(inline.textContent.trim()), (c) => c.charCodeAt(0));
    // Normal version: read it from lib/pdfjs
    const response = await fetch("lib/pdfjs/" + folder + filename);
    if (!response.ok) throw new Error("Missing " + filename);
    return new Uint8Array(await response.arrayBuffer());
  }
}

// ---------- One background worker for all the small pictures ----------

// Normally pdf.js starts a new worker for every PDF and stops it afterwards. Starting one is more work than
// drawing a small picture, so the thumbnails, the page view and the .zip preview share one.
// It is never stopped while a PDF is open in it. When it hasn't been needed for a while it is stopped,
// because even a waiting worker takes memory. If it crashes, the next PDF gets a new one.
const WORKER_IDLE_SECONDS = 30;   // how long the worker waits for more PDFs before it's stopped
const WORKER_SILENT_SECONDS = 30; // it has crashed if it gives no sign of life for this long
let sharedWorker = null; // the worker in use now (null when there isn't one), see startSharedWorker

function startSharedWorker(pdfjs) {
  const shared = { worker: new pdfjs.PDFWorker({ verbosity: 0 }), openPdfs: 0, idleSeconds: 0, silentSeconds: 0 };
  // This promise fails when the worker is stopped, so nothing keeps waiting for a worker that's gone
  shared.stopped = new Promise((resolve, reject) => { shared.reportStopped = reject; });
  shared.stopped.catch(() => {}); // being stopped isn't a problem if nothing was waiting
  shared.worker.promise.catch(() => stopSharedWorker(shared)); // it couldn't start: the next PDF tries again
  shared.clock = setInterval(() => checkSharedWorker(shared), 1000);
  return shared;
}

// Runs once a second: is the worker still needed, and is it still alive? A crashed worker doesn't tell us,
// so we keep asking it something. (Counting seconds this way is safe when the computer goes to sleep.)
function checkSharedWorker(shared) {
  if (shared.openPdfs === 0) shared.idleSeconds++;
  if (shared.idleSeconds >= WORKER_IDLE_SECONDS || shared.silentSeconds >= WORKER_SILENT_SECONDS) {
    stopSharedWorker(shared);
    return;
  }
  const messages = shared.worker.messageHandler;
  if (!messages) return; // it's still starting (it may be downloading on a slow connection)
  shared.silentSeconds++;
  // "configure" is a message that pdf.js's worker answers and that changes nothing here
  messages.sendWithPromise("configure", { verbosity: 0 }).then(() => { shared.silentSeconds = 0; }, () => {});
}

function stopSharedWorker(shared) {
  clearInterval(shared.clock);
  if (sharedWorker === shared) sharedWorker = null; // the next PDF starts a new one
  shared.worker.destroy();
  shared.reportStopped(new Error("The PDF reader's background worker stopped."));
}

// Open a PDF in the shared worker, run usePdf(pdf) with it, and close the PDF again, however that went.
// data is the PDF's bytes (pdf.js takes them over).
async function withPdfInSharedWorker(data, password, usePdf) {
  const pdfjs = await loadPdfJs();
  if (!sharedWorker) sharedWorker = startSharedWorker(pdfjs);
  const shared = sharedWorker;
  const loading = pdfjs.getDocument({
    worker: shared.worker,
    data,
    password: password || undefined, // copy-protected PDFs open by themselves
    BinaryDataFactory: HelperFiles,
    useWorkerFetch: false, // ask HelperFiles for helper files
    verbosity: 0,          // only report real errors
  });
  shared.openPdfs++;
  try {
    await Promise.race([loading.promise.then(usePdf), shared.stopped]);
  } finally {
    await Promise.race([loading.destroy(), shared.stopped]).catch(() => {}); // close the PDF; the worker keeps running
    shared.openPdfs--;
    shared.idleSeconds = 0;
  }
}

// Browsers can't make enormous pictures (phones especially), so giant pages get shrunk to fit these
const MAX_PIXELS = 16000000;
const MAX_SIDE = 16000;

// Open a PDF with pdf.js and hand over its chosen pages (from the "Pages" box), one at a time.
// usePage(page, rotation, pageIndex, pageCount) runs for each page; rotation is the page's own turn plus
// yours (the row's ↻ and that page's ↻ from the page view).
async function forEachPdfJsPage(file, usePage) {
  const info = fileInfo.get(file);
  const pdfjs = await loadPdfJs();
  const loading = pdfjs.getDocument({
    data: await pdfBytesFor(file), // with your signatures and answers (see above)
    password: info.password || undefined, // copy-protected PDFs open by themselves
    BinaryDataFactory: HelperFiles,
    useWorkerFetch: false, // ask HelperFiles for helper files
    verbosity: 0,          // only report real errors
  });
  try {
    const pdf = await loading.promise;
    const pageCount = pdf.numPages;
    for (const index of parsePageRange(info.pageRange, pageCount)) {
      const page = await pdf.getPage(index + 1); // pdf.js counts pages from 1
      const rotation = (page.rotate + turnForPage(info, index)) % 360;
      await usePage(page, rotation, index, pageCount);
      page.cleanup();
    }
  } finally {
    await loading.destroy(); // close the PDF and stop its background worker
  }
}

// Draw one pdf.js page on a new canvas, on white. scale 1 means 72 pixels per inch.
async function drawPdfPage(page, rotation, scale) {
  const viewport = page.getViewport({ scale, rotation });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  await page.render({ canvasContext: canvas.getContext("2d"), viewport, background: "#ffffff" }).promise;
  return canvas;
}

// Draw the chosen pages of a PDF as pictures, one at a time.
// For each page, beforePage() runs first (to update the progress message),
// then gotPicture(blob, pageIndex, pageCount) receives the finished picture.
async function pdfToPictures(file, type, quality, beforePage, gotPicture) {
  await forEachPdfJsPage(file, async (page, rotation, index, pageCount) => {
    beforePage();
    // Sharpness is in "dots per inch"; PDF sizes are in points (72 per inch)
    const pageSize = page.getViewport({ scale: 1, rotation });
    const scale = Math.min(
      Number(sharpnessSelect.value) / 72,
      Math.sqrt(MAX_PIXELS / (pageSize.width * pageSize.height)),
      MAX_SIDE / pageSize.width,
      MAX_SIDE / pageSize.height
    );
    const canvas = await drawPdfPage(page, rotation, scale);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    canvas.width = canvas.height = 0; // free the memory straight away
    if (blob === null) throw new Error("The browser could not save this page as a picture.");
    await gotPicture(blob, index, pageCount);
  });
}
