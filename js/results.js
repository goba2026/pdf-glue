// The result panel: after a job finishes, it shows a preview of what was made, its name and size,
// and buttons to Download, Print or Close. If "Download straight away" is ticked, it's skipped.
// (All the js/ files share one set of names; index.html loads them in order.)

const resultPanel = document.getElementById("resultPanel");
const resultName = document.getElementById("resultName");
const resultDetails = document.getElementById("resultDetails");
const resultPreview = document.getElementById("resultPreview");
const resultDownload = document.getElementById("resultDownload");
const resultPrint = document.getElementById("resultPrint");
const resultClose = document.getElementById("resultClose");
const skipPreview = document.getElementById("skipPreview");
const printArea = document.getElementById("printArea");

const PREVIEW_PAGES = 10;   // a PDF preview shows this many pages; download it to see the rest
const PREVIEW_FILES = 60;   // a .zip preview lists this many files
const PREVIEW_THUMBS = 20;  // ...and draws small pictures of this many PDFs inside it

// What the panel is showing: { blob, name, kind ("pdf", "picture" or "zip"), files (inside a zip) }
let currentResult = null;
const STALE_RESULT_MESSAGE = "Your files or settings changed. Create the result again.";

// Remember only what made the output. A thumbnail or an open help panel isn't a change.
// File and edit objects are compared by identity; large pictures are never copied here.
function resultInputs() {
  return selectedFiles.map((file) => {
    const info = fileInfo.get(file);
    let pages = info.pageRange;
    if (info.kind === "pdf" && info.pages) {
      try { pages = parsePageRange(pages, info.pages).join(","); } catch (error) { /* still typing */ }
    }
    return { file, edits: info.edits, rotation: info.rotation, pages, turns: JSON.stringify(info.pageTurns || {}) };
  });
}

function checkCurrentResult() {
  if (!currentResult) return false;
  const before = currentResult.inputs;
  const now = resultInputs();
  const changed = before.length !== now.length || now.some((entry, index) => {
    const old = before[index];
    return entry.file !== old.file || entry.edits !== old.edits || entry.rotation !== old.rotation ||
      entry.pages !== old.pages || entry.turns !== old.turns;
  }) || settingsControls.some((control, index) => settingValue(control) !== currentResult.settings[index]);
  if (!changed) return false;
  closeResult({ quietly: true });
  setStatus(STALE_RESULT_MESSAGE);
  return true;
}
// Temporary addresses for blobs (so <img> can show them). Freed when the panel closes.
let previewUrls = [];
// Goes up by one each time the panel changes, so a slow preview that's still drawing knows to stop
let previewRun = 0;
// The invisible frame used to print a PDF (see printPdfInFrame)
let printFrame = null;

// Hand over a finished result: download it straight away, or show it in the panel.
//   files: for a .zip, the list of { name, blob } inside it (so the preview can show them)
//   note:  an extra sentence for the message, like "It was made smaller to fit."
function handOver(blob, fileName, { files = null, note = "" } = {}) {
  const start = "Done! " + (note ? note + " " : "");
  if (skipPreview.checked) {
    download(blob, fileName);
    setStatus(start + "Your download should start.");
    return;
  }
  showResult(blob, fileName, files);
  setStatus(start + "Have a look below, then download or print it.");
}

// What kind of file is this? "pdf", "picture" or "zip"
function resultKind(blob, name) {
  if (blob.type === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  if (blob.type.startsWith("image/") || /\.(png|jpe?g)$/i.test(name)) return "picture";
  return "zip";
}

// 1234567 -> "1.2 MB", 2048 -> "2 KB"
function friendlySize(bytes) {
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + " KB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
}

// A temporary address for a blob, freed when the panel closes
function previewUrl(blob) {
  const url = URL.createObjectURL(blob);
  previewUrls.push(url);
  return url;
}

function showResult(blob, fileName, files) {
  closeResult({ quietly: true }); // clear away the last one first
  const kind = resultKind(blob, fileName);
  currentResult = { blob, name: fileName, kind, files, inputs: resultInputs(), settings: settingsControls.map(settingValue) };
  resultName.textContent = fileName;
  resultDetails.textContent = friendlySize(blob.size) + (files ? " · " + files.length + " files inside" : "");
  // Print works for PDFs and pictures (and a .zip that only has pictures in it)
  resultPrint.hidden = !(kind !== "zip" || files.every((file) => resultKind(file.blob, file.name) === "picture"));
  resultPanel.hidden = false;

  const run = ++previewRun;
  if (kind === "picture") showPicturePreview(blob, fileName);
  else if (kind === "pdf") showPdfPreview(blob, run);
  else showZipPreview(files, run);

  resultPanel.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  resultDownload.focus({ preventScroll: true });
}

// Close the panel and free everything it was holding.
// quietly: true when it's just making room for a new result (keep the message and where you are)
function closeResult({ quietly = false } = {}) {
  const wasOpen = !resultPanel.hidden;
  previewRun++; // stop any preview that's still being drawn
  currentResult = null;
  resultPanel.hidden = true;
  resultPreview.replaceChildren();
  clearPrintArea();
  for (const url of previewUrls) URL.revokeObjectURL(url);
  previewUrls = [];
  if (wasOpen && !quietly) {
    setStatus("");
    combineButton.focus({ preventScroll: true }); // so keyboard users don't get lost
  }
}

// ---------- The preview ----------

function showPicturePreview(blob, fileName) {
  const picture = document.createElement("img");
  picture.src = previewUrl(blob);
  picture.alt = "Preview of " + fileName;
  picture.className = "result-picture";
  resultPreview.append(picture);
}

// Add a line of text to the preview (for "Showing the first 10 pages" and similar)
function previewNote(text) {
  const note = document.createElement("p");
  note.className = "result-note";
  note.textContent = text;
  resultPreview.append(note);
  return note;
}

// Draw the first pages of a PDF with pdf.js, one under the other
async function showPdfPreview(blob, run) {
  const loadingNote = previewNote("Drawing the preview...");
  let loading;
  try {
    const pdfjs = await loadPdfJs();
    loading = pdfjs.getDocument({
      data: new Uint8Array(await blob.arrayBuffer()),
      BinaryDataFactory: HelperFiles, // see js/pdfs.js
      useWorkerFetch: false,
      verbosity: 0,
    });
    const pdf = await loading.promise;
    if (run !== previewRun) return; // the panel moved on while we were opening the PDF
    const pageCount = pdf.numPages;
    resultDetails.textContent += " · " + pageCount + (pageCount === 1 ? " page" : " pages");
    // Sharp enough for this screen (phones and Retina screens have more pixels per point)
    const longestSide = Math.round(Math.min(2, window.devicePixelRatio || 1) * 700);
    for (let number = 1; number <= Math.min(pageCount, PREVIEW_PAGES); number++) {
      const page = await pdf.getPage(number);
      const canvas = await drawPageSmall(page, longestSide, page.rotate); // see js/pages.js
      if (run !== previewRun) return;
      const picture = document.createElement("img");
      picture.className = "result-page";
      picture.alt = "Page " + number;
      // Stored as a JPG (much less memory than a canvas), then the canvas is freed
      const pageBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
      canvas.width = canvas.height = 0;
      if (run !== previewRun) return;
      picture.src = previewUrl(pageBlob);
      loadingNote.before(picture);
    }
    loadingNote.textContent = pageCount > PREVIEW_PAGES
      ? "Showing the first " + PREVIEW_PAGES + " of " + pageCount + " pages. Download it to see them all."
      : "";
    loadingNote.hidden = pageCount <= PREVIEW_PAGES;
  } catch (error) {
    if (run !== previewRun) return;
    resultPreview.replaceChildren();
    // A PDF you locked with "More options" can't be opened without its password, so say so
    previewNote(error && error.name === "PasswordException"
      ? "It's locked with your password, so there's no preview. Download it and open it with your password."
      : "A preview isn't available here, but you can still download it.");
  } finally {
    if (loading) loading.destroy(); // close the PDF and stop pdf.js's background worker
  }
}

// List the files inside a .zip, with small pictures where that's quick
async function showZipPreview(files, run) {
  const list = document.createElement("ul");
  list.className = "result-files";
  resultPreview.append(list);
  const pdfThumbs = []; // PDFs get their first page drawn afterwards, one at a time
  for (const file of files.slice(0, PREVIEW_FILES)) {
    const item = document.createElement("li");
    const thumb = document.createElement("span");
    thumb.className = "thumb";
    if (resultKind(file.blob, file.name) === "picture") {
      const picture = document.createElement("img");
      picture.src = previewUrl(file.blob);
      picture.alt = "";
      thumb.append(picture);
    } else {
      thumb.textContent = "PDF";
      if (pdfThumbs.length < PREVIEW_THUMBS) pdfThumbs.push({ thumb, blob: file.blob });
    }
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = file.name;
    const size = document.createElement("span");
    size.className = "size";
    size.textContent = friendlySize(file.blob.size);
    const words = document.createElement("span");
    words.className = "row-text";
    words.append(name, size);
    item.append(thumb, words);
    list.append(item);
  }
  if (files.length > PREVIEW_FILES) previewNote("...and " + (files.length - PREVIEW_FILES) + " more.");

  // Small pictures of each PDF's first page. If pdf.js can't load, the "PDF" boxes stay.
  for (const { thumb, blob } of pdfThumbs) {
    let loading;
    try {
      const pdfjs = await loadPdfJs();
      if (run !== previewRun) return;
      loading = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), BinaryDataFactory: HelperFiles, useWorkerFetch: false, verbosity: 0 });
      const page = await (await loading.promise).getPage(1);
      const canvas = await drawPageSmall(page, 88, page.rotate);
      if (run !== previewRun) return;
      thumb.replaceChildren(canvas);
    } catch (error) {
      return; // no pdf.js here: keep the plain boxes
    } finally {
      if (loading) loading.destroy();
    }
  }
}

// ---------- Download and Print ----------

resultDownload.addEventListener("click", () => {
  if (currentResult) download(currentResult.blob, currentResult.name);
});
resultClose.addEventListener("click", () => closeResult());

resultPrint.addEventListener("click", async () => {
  if (!currentResult) return;
  const printing = currentResult;
  resultPrint.disabled = true;
  try {
    if (currentResult.kind === "pdf" && browserPrintsPdfsItself()) {
      printPdfInFrame(currentResult.blob);
    } else if (currentResult.kind === "pdf") {
      await printPdfAsPictures(currentResult.blob);
    } else {
      const pictures = currentResult.files ? currentResult.files.map((file) => file.blob) : [currentResult.blob];
      await printPictures(pictures);
    }
  } catch (error) {
    if (currentResult === printing) setStatus("Printing didn't work this time. Download the file and print it from there instead.", true);
  } finally {
    resultPrint.disabled = false;
  }
});

// Can this browser print a PDF itself, using its own built-in PDF viewer? Chrome and Edge on a computer
// can, and print it perfectly. Elsewhere (phones, Safari, Firefox) we print pictures of the pages instead,
// which works everywhere.
function browserPrintsPdfsItself() {
  const phoneOrTablet = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const chromeOrEdge = /Chrome\//.test(navigator.userAgent) && !/OPR\//.test(navigator.userAgent);
  return navigator.pdfViewerEnabled === true && chromeOrEdge && !phoneOrTablet;
}

// Open the browser's print window for a page or frame. (Its own function so the tests can watch it.)
function askBrowserToPrint(win) {
  win.focus();
  win.print();
}

// Load the PDF into an invisible frame and print that frame: the browser's PDF viewer does the printing
function printPdfInFrame(blob) {
  clearPrintArea();
  const frame = document.createElement("iframe");
  frame.className = "print-frame"; // tiny and out of sight (a frame that's display: none won't print)
  frame.title = "PDF for printing";
  frame.addEventListener("load", () => {
    // Give the PDF viewer a moment to start, then print
    setTimeout(() => {
      if (printFrame !== frame || currentResult?.blob !== blob) return;
      try {
        askBrowserToPrint(frame.contentWindow);
      } catch (error) {
        printPdfAsPictures(blob); // the frame wouldn't print: fall back to pictures
      }
    }, 300);
  }, { once: true });
  frame.src = previewUrl(blob);
  document.body.append(frame);
  printFrame = frame;
}

// Draw every page of the PDF as a picture, then print those pictures
async function printPdfAsPictures(blob) {
  const run = previewRun;
  const pdfjs = await loadPdfJs();
  const loading = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), BinaryDataFactory: HelperFiles, useWorkerFetch: false, verbosity: 0 });
  const pictures = [];
  try {
    const pdf = await loading.promise;
    for (let number = 1; number <= pdf.numPages; number++) {
      if (run !== previewRun) return;
      setStatus("Getting page " + number + " of " + pdf.numPages + " ready to print...");
      const page = await pdf.getPage(number);
      // 150 dots per inch: sharp on paper, but not so big that phones run out of memory
      const size = page.getViewport({ scale: 1 });
      const scale = Math.min(150 / 72, Math.sqrt(MAX_PIXELS / 4 / (size.width * size.height)));
      const canvas = await drawPdfPage(page, page.rotate, scale); // see js/pdfs.js
      pictures.push(await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92)));
      canvas.width = canvas.height = 0;
      page.cleanup();
    }
  } finally {
    loading.destroy();
  }
  if (run !== previewRun) return;
  setStatus("Done! Your print window should open.");
  await printPictures(pictures);
}

// Put pictures in the print area (each on its own sheet of paper) and print the page.
// While printing, the page itself is hidden (see "printing-result" in css/style.css).
async function printPictures(blobs) {
  const run = previewRun;
  clearPrintArea();
  for (const blob of blobs) {
    const picture = document.createElement("img");
    picture.src = previewUrl(blob);
    picture.alt = "";
    printArea.append(picture);
    await picture.decode().catch(() => {});
    if (run !== previewRun) return; // the preview was closed or changed while loading
    // Very tall pictures (like "one long picture") flow over several sheets instead of being squashed onto one
    if (picture.naturalHeight > picture.naturalWidth * 2) picture.classList.add("tall");
  }
  document.body.classList.add("printing-result");
  askBrowserToPrint(window);
}

function clearPrintArea() {
  printArea.replaceChildren();
  if (printFrame) printFrame.remove();
  printFrame = null;
  document.body.classList.remove("printing-result");
}

// After printing, show the page normally again if you print it yourself (Ctrl+P)
window.addEventListener("afterprint", () => document.body.classList.remove("printing-result"));
