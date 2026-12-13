// The extra choices for PDF results ("One PDF" and "Separate PDFs"), under "More options":
// make smaller, same page size, page numbers, watermark, bookmarks, and lock with a password.
// combineToPdf and splitToPdfs (js/outputs.js) hand their finished document to finishPdf(),
// which applies the choices and gives back the bytes to save.
// (All the js/ files share one set of names; index.html loads them in order.)

const pdfOptions = document.getElementById("pdfOptions");
const pdfOptionsSummary = document.getElementById("pdfOptionsSummary");
const compressSelect = document.getElementById("compressSelect");
const compressHint = document.getElementById("compressHint");
const samePageSizeSelect = document.getElementById("samePageSizeSelect");
const pageNumbersSelect = document.getElementById("pageNumbersSelect");
const pageNumberStyleSelect = document.getElementById("pageNumberStyleSelect");
const watermarkBox = document.getElementById("watermarkBox");
const watermarkHint = document.getElementById("watermarkHint");
const bookmarksRow = document.getElementById("bookmarksRow");
const bookmarksCheckbox = document.getElementById("bookmarksCheckbox");
const lockCheckbox = document.getElementById("lockCheckbox");
const lockRow = document.getElementById("lockRow");
const lockPasswordBox = document.getElementById("lockPasswordBox");
const lockShowButton = document.getElementById("lockShowButton");

// ---------- The choices on the page ----------

// Show the options only for PDF results, and keep the hints and the short summary up to date.
// main.js calls this whenever the Output changes (and once at the start).
function updatePdfOptions() {
  const mode = outputFormat.value;
  pdfOptions.hidden = mode !== "pdf" && mode !== "split";
  bookmarksRow.hidden = mode !== "pdf"; // bookmarks only make sense when files are glued together
  pageNumberStyleSelect.hidden = pageNumbersSelect.value === "off";
  lockRow.hidden = !lockCheckbox.checked;
  compressHint.textContent = {
    off: "",
    gentle: "Shrinks big photos inside the PDF. Text stays selectable.",
    strong: "Every page becomes a picture. Text will no longer be searchable or selectable, and form fields will no longer be fillable. Choose Gentle to keep them.",
  }[compressSelect.value];
  watermarkHint.textContent = unusableWatermarkCharacters(watermarkBox.value)
    ? "Some characters (like emoji) can't be used in a watermark and will be left out."
    : "Leave empty for none. Not remembered.";
  watermarkHint.classList.toggle("warning", watermarkHint.textContent.startsWith("Some"));

  // A short list of what's switched on, shown next to "More options" so you can see it while it's folded away.
  // (Bookmarks are left out: they're on unless you untick them, and they don't change how pages look.)
  const on = [];
  if (compressSelect.value === "gentle") on.push("smaller");
  if (compressSelect.value === "strong") on.push("Strong: pages become pictures");
  if (samePageSizeSelect.value !== "keep") on.push(samePageSizeSelect.value === "a4" ? "A4 pages" : "Letter pages");
  if (pageNumbersSelect.value !== "off") on.push("page numbers");
  if (watermarkBox.value.trim() !== "") on.push("watermark");
  if (lockCheckbox.checked) on.push("password");
  pdfOptionsSummary.textContent = on.length > 0 ? "(" + on.join(", ") + ")" : "";
}
for (const control of [compressSelect, samePageSizeSelect, pageNumbersSelect, pageNumberStyleSelect, bookmarksCheckbox, lockCheckbox]) {
  control.addEventListener("change", updatePdfOptions);
}
watermarkBox.addEventListener("input", updatePdfOptions);
lockCheckbox.addEventListener("change", () => {
  if (lockCheckbox.checked) lockPasswordBox.focus();
});

// Opening a protected source does not lock the copy we make from it.
const protectionNote = document.getElementById("protectionNote");
const protectionText = document.getElementById("protectionText");
const openLock = document.getElementById("openLock");
function updateProtectionNote() {
  const unlocked = selectedFiles.some((file) => {
    const info = fileInfo.get(file);
    return info.kind === "pdf" && info.state === "ok" && Boolean(info.password);
  });
  const pdf = outputFormat.value === "pdf" || outputFormat.value === "split";
  protectionNote.hidden = !unlocked || (pdf && lockCheckbox.checked && lockPasswordBox.value !== "");
  openLock.hidden = !pdf;
  protectionText.textContent = protectionNote.hidden ? "" : !pdf
    ? "Your PDF password won’t protect the pictures. Share them only with people you trust."
    : outputFormat.value === "split"
      ? "The new PDFs will not need a password. You can lock them in More options."
      : "The new PDF will not need a password. You can lock it in More options.";
}
openLock.addEventListener("click", () => {
  if (jobRunning) return;
  pdfOptions.open = true;
  const field = lockCheckbox.checked ? lockPasswordBox : lockCheckbox;
  field.focus({ preventScroll: true });
  field.scrollIntoView({ block: "center" });
});

// The Show / Hide button next to the password
lockShowButton.addEventListener("click", () => {
  const showing = lockPasswordBox.type === "text";
  lockPasswordBox.type = showing ? "password" : "text";
  lockShowButton.textContent = showing ? "Show" : "Hide";
  lockShowButton.setAttribute("aria-pressed", String(!showing));
});

// Read all the choices at once
function readPdfOptions() {
  return {
    compress: compressSelect.value,          // "off", "gentle" or "strong"
    pageSize: samePageSizeSelect.value,      // "keep", "letter" or "a4"
    numbers: pageNumbersSelect.value,        // "off", "center" or "right"
    numberStyle: pageNumberStyleSelect.value, // "plain" (1) or "of" (Page 1 of 9)
    watermark: watermarkBox.value.trim(),
    bookmarks: bookmarksCheckbox.checked,
    lock: lockCheckbox.checked,
    password: lockPasswordBox.value,
  };
}

// Check the choices before any work starts. Returns false, after explaining, if something is missing.
// combineToPdf and splitToPdfs call this first.
async function pdfOptionsReady() {
  pdfReport = newPdfReport();
  const choices = readPdfOptions();
  if (choices.lock && choices.password === "") {
    pdfOptions.open = true;
    lockPasswordBox.focus();
    setStatus("Please type the password to lock the PDF with, or untick \"Lock with a password\".", true);
    return false;
  }
  if (choices.compress === "strong") {
    // Strong redraws every page with pdf.js, so make sure it can load before doing anything
    try {
      await loadPdfJs();
    } catch (error) {
      setStatus("Nothing was made. \"Make smaller: Strong\" needs the part that draws PDF pages, and it couldn't load. " +
        "If you opened index.html straight from a folder, use the website or the single-file version, or choose Gentle.", true);
      return false;
    }
  }
  return true;
}

// ---------- The finishing step ----------

// Apply every chosen option to a finished document and give back the bytes to save.
// sources (One PDF only) lists each original file: { title, pageIndex } where its first page is.
//
// The order matters:
//   1. Same page size first, so page numbers and the watermark are placed on the final page shape.
//   2. Page numbers and the watermark next, so "Strong" (below) bakes them into the pictures.
//   3. Bookmarks. They point at pages, so they don't care about sizes or numbers.
//   4. Make smaller. "Gentle" only shrinks photos, so everything above stays. "Strong" builds a
//      brand-new PDF out of pictures, which would lose the bookmarks, so it adds them again itself.
//   5. Lock last: locking scrambles the whole file, so nothing can be changed (or shrunk) after it.
async function finishPdf(doc, sources = []) {
  const choices = readPdfOptions();
  if (choices.pageSize !== "keep") makePagesSameSize(doc, choices.pageSize);
  if (choices.numbers !== "off" || choices.watermark !== "") await stampPages(doc, choices);
  const bookmarks = choices.bookmarks ? usableBookmarks(sources, doc.getPageCount()) : [];
  addBookmarks(doc, bookmarks);

  let bytes = await doc.save();
  const sizeBefore = bytes.length;
  if (choices.compress === "gentle") bytes = await compressGently(doc, bytes);
  if (choices.compress === "strong") bytes = await compressStrongly(bytes, bookmarks);
  if (choices.lock) bytes = await lockPdf(bytes, choices.password);

  // Remember what happened, for the "Done!" message (see showPdfReport)
  pdfReport.before += sizeBefore;
  pdfReport.after += bytes.length;
  pdfReport.compressed = choices.compress !== "off";
  pdfReport.locked = choices.lock;
  return bytes;
}

// ---------- The "Done!" message ----------

// What finishPdf did this time. pdfOptionsReady starts a fresh one before each run.
function newPdfReport() {
  return { before: 0, after: 0, compressed: false, locked: false };
}
let pdfReport = newPdfReport();

// "4200000" -> "4.2 MB"
function readableSize(bytes) {
  if (bytes < 1000000) return Math.max(1, Math.round(bytes / 1000)) + " KB";
  return (bytes / 1000000).toFixed(1) + " MB";
}

// Add what the options did to the "Done!" message, e.g. "Done! 4.2 MB → 1.1 MB. Your download should start."
// Called right after the result is handed over.
function showPdfReport() {
  const report = pdfReport;
  pdfReport = newPdfReport();
  if (status.classList.contains("error") || !status.textContent.startsWith("Done!")) return;
  let before = "";
  let after = "";
  if (report.compressed && report.before > 0) {
    before = report.after < report.before
      ? readableSize(report.before) + " → " + readableSize(report.after) + "."
      : "It was already about as small as it can be (" + readableSize(report.after) + ").";
  }
  // Someone who unlocked a file and didn't lock the result should know the password is gone
  const unlockedSomething = selectedFiles.some((file) => (fileInfo.get(file).password || "") !== "");
  if (report.locked) after = "It's locked with your password.";
  else if (unlockedSomething) after = "Saved without a password.";
  status.textContent = status.textContent.replace(/^Done!/, before ? "Done! " + before : "Done!") + (after ? " " + after : "");
}

// ---------- 1. Same page size ----------

// Sizes in points (72 per inch), short side first
const SAME_PAGE_SIZES = { letter: [612, 792], a4: [595.28, 841.89] };

// Make every page Letter or A4. Each page keeps its direction (wide pages become wide Letter/A4),
// and what's on it is shrunk or grown to fit and centered. Nothing is redrawn, so text stays text.
function makePagesSameSize(doc, choice) {
  const [short, long] = SAME_PAGE_SIZES[choice];
  for (const page of doc.getPages()) {
    const box = page.getCropBox(); // the part of the page you can see
    const wide = box.width > box.height;
    const width = wide ? long : short;
    const height = wide ? short : long;
    if (Math.abs(box.width - width) < 1 && Math.abs(box.height - height) < 1) continue; // already right

    // Shrink (or grow) by the same amount both ways, so nothing gets stretched, then center it
    const scale = Math.min(width / box.width, height / box.height);
    const moveX = (width - box.width * scale) / 2 - box.x * scale;
    const moveY = (height - box.height * scale) / 2 - box.y * scale;

    // Put the page's drawing instructions between "save, then scale and move" and "restore"
    page.node.normalize();
    const context = doc.context;
    const start = context.register(context.contentStream([
      PDFLib.pushGraphicsState(),
      PDFLib.concatTransformationMatrix(scale, 0, 0, scale, moveX, moveY),
    ]));
    const end = context.register(context.contentStream([PDFLib.popGraphicsState()]));
    page.node.wrapContentStreams(start, end);
    // pdf-lib remembers the last drawing it added to a page (like a picture's) and would add more to it,
    // which is now inside the scaling. Make it forget, so page numbers go after the "restore".
    page.contentStream = undefined;
    moveAnnotations(page, scale, moveX, moveY); // links and form fields move along with the page

    page.setMediaBox(0, 0, width, height);
    page.setCropBox(0, 0, width, height);
    for (const name of ["BleedBox", "TrimBox", "ArtBox"]) page.node.delete(PDFLib.PDFName.of(name));
  }
}

// Links, form fields and notes on a page have their own positions; move and scale them the same way
function moveAnnotations(page, scale, moveX, moveY) {
  const annotations = page.node.Annots();
  if (!annotations) return;
  // Change a list of numbers that are x, y, x, y... positions
  const movePoints = (list) => {
    if (!(list instanceof PDFLib.PDFArray)) return;
    for (let i = 0; i < list.size(); i++) {
      const number = list.lookup(i);
      if (!(number instanceof PDFLib.PDFNumber)) return;
      list.set(i, PDFLib.PDFNumber.of(number.asNumber() * scale + (i % 2 === 0 ? moveX : moveY)));
    }
  };
  for (let i = 0; i < annotations.size(); i++) {
    const annotation = annotations.lookup(i);
    if (!(annotation instanceof PDFLib.PDFDict)) continue;
    for (const key of ["Rect", "QuadPoints", "Vertices", "L", "CL"]) movePoints(annotation.lookup(PDFLib.PDFName.of(key)));
    const ink = annotation.lookup(PDFLib.PDFName.of("InkList"));
    if (ink instanceof PDFLib.PDFArray) {
      for (let j = 0; j < ink.size(); j++) movePoints(ink.lookup(j));
    }
  }
}

// ---------- 2. Page numbers and watermark ----------

// A page as you see it. PDF pages can be stored turned (a "rotation"); this works out the size as you
// see it, and turns a spot measured on the page as you see it (from its bottom-left corner) into the
// PDF's own coordinates. Things drawn at the spot need turning by `rotation` too, to look upright.
function pageAsSeen(page) {
  const box = page.getCropBox();
  const rotation = ((page.getRotation().angle % 360) + 360) % 360;
  const sideways = rotation === 90 || rotation === 270;
  return {
    width: sideways ? box.height : box.width,
    height: sideways ? box.width : box.height,
    rotation,
    toPdf(x, y) {
      if (rotation === 90) return { x: box.x + box.width - y, y: box.y + x };
      if (rotation === 180) return { x: box.x + box.width - x, y: box.y + box.height - y };
      if (rotation === 270) return { x: box.x + y, y: box.y + box.height - x };
      return { x: box.x + x, y: box.y + y };
    },
  };
}

// The standard PDF fonts can only write ordinary letters (A–Z with accents, numbers, punctuation).
// Is there anything else in this text, like emoji or Chinese characters?
function unusableWatermarkCharacters(text) {
  return [...text].some((character) => !canWrite(character));
}
function canWrite(character) {
  const code = character.codePointAt(0);
  // Latin-1 letters, plus the few extra ones the standard fonts have (like € and curly quotes)
  return (code >= 32 && code <= 126) || (code >= 160 && code <= 255) || "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ".includes(character);
}

// Draw the page numbers and the watermark on every page
async function stampPages(doc, choices) {
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
  const watermark = [...choices.watermark].filter(canWrite).join("").trim();
  const pages = doc.getPages();
  pages.forEach((page, index) => {
    const seen = pageAsSeen(page);
    if (watermark !== "") drawWatermark(page, seen, watermark, boldFont);
    if (choices.numbers !== "off") {
      const label = choices.numberStyle === "of" ? "Page " + (index + 1) + " of " + pages.length : String(index + 1);
      drawPageNumber(page, seen, label, font, choices.numbers);
    }
  });
}

// A small page number at the bottom, on a white patch so it can be read on any background
function drawPageNumber(page, seen, label, font, where) {
  const size = Math.min(14, Math.max(8, Math.min(seen.width, seen.height) / 60)); // 10pt on Letter
  const textWidth = font.widthOfTextAtSize(label, size);
  const margin = size * 2.2; // distance from the edge of the page
  const left = where === "center" ? (seen.width - textWidth) / 2 : seen.width - margin - textWidth;
  const bottom = margin; // where the bottom of the letters sits
  const padding = size * 0.4;
  const angle = PDFLib.degrees(seen.rotation); // turn with the page, so it looks upright
  const patch = seen.toPdf(left - padding, bottom - size * 0.25 - padding);
  page.drawRectangle({
    x: patch.x, y: patch.y, width: textWidth + 2 * padding, height: size * 1.05 + 2 * padding,
    rotate: angle, color: PDFLib.rgb(1, 1, 1), opacity: 0.8,
  });
  const spot = seen.toPdf(left, bottom);
  page.drawText(label, { x: spot.x, y: spot.y, size, font, rotate: angle, color: PDFLib.rgb(0.15, 0.15, 0.15) });
}

// Big, light, see-through words corner to corner across the middle of the page
function drawWatermark(page, seen, text, font) {
  const slope = Math.atan2(seen.height, seen.width); // from the bottom-left corner to the top-right one
  const diagonal = Math.hypot(seen.width, seen.height);
  // As big as fits nicely along the diagonal, but short words shouldn't become enormous
  const size = Math.min((diagonal * 0.6) / font.widthOfTextAtSize(text, 1), Math.min(seen.width, seen.height) / 4);
  const textWidth = font.widthOfTextAtSize(text, size);
  const letterHeight = size * 0.72; // capital letters are about this tall
  // Start half the text's length back from the middle (and half a letter down), so it ends up centered
  const startX = seen.width / 2 - (textWidth / 2) * Math.cos(slope) + (letterHeight / 2) * Math.sin(slope);
  const startY = seen.height / 2 - (textWidth / 2) * Math.sin(slope) - (letterHeight / 2) * Math.cos(slope);
  const spot = seen.toPdf(startX, startY);
  page.drawText(text, {
    x: spot.x, y: spot.y, size, font,
    rotate: PDFLib.degrees(seen.rotation + (slope * 180) / Math.PI),
    color: PDFLib.rgb(0.5, 0.5, 0.5), opacity: 0.25,
  });
}

// ---------- 3. Bookmarks ----------

// Leave out files that ended up with no pages, and anything pointing past the end
function usableBookmarks(sources, pageCount) {
  return sources.filter((source, i) => {
    const next = i + 1 < sources.length ? sources[i + 1].pageIndex : pageCount;
    return source.pageIndex < next && source.pageIndex < pageCount;
  });
}

// Add bookmarks (the "outline" in a PDF reader's sidebar): one per original file, each jumping to the
// file's first page. A PDF stores them as a chain of small dictionaries, each pointing at the one
// before and after it, all hanging off an "Outlines" dictionary in the document's catalog.
function addBookmarks(doc, bookmarks) {
  if (bookmarks.length < 2) return; // one bookmark for the whole file isn't much help
  const context = doc.context;
  const pages = doc.getPages();
  const outlinesRef = context.nextRef();
  const itemRefs = bookmarks.map(() => context.nextRef());
  bookmarks.forEach((bookmark, i) => {
    const page = pages[bookmark.pageIndex];
    const seen = pageAsSeen(page);
    const topLeft = seen.toPdf(0, seen.height); // jump to the top-left corner of the page as you see it
    const item = context.obj({
      Title: PDFLib.PDFHexString.fromText(bookmark.title), // works for any language
      Parent: outlinesRef,
      Dest: [page.ref, "XYZ", topLeft.x, topLeft.y, null], // null: keep the reader's zoom
    });
    if (i > 0) item.set(PDFLib.PDFName.of("Prev"), itemRefs[i - 1]);
    if (i < bookmarks.length - 1) item.set(PDFLib.PDFName.of("Next"), itemRefs[i + 1]);
    context.assign(itemRefs[i], item);
  });
  context.assign(outlinesRef, context.obj({
    Type: "Outlines",
    First: itemRefs[0],
    Last: itemRefs[itemRefs.length - 1],
    Count: bookmarks.length,
  }));
  doc.catalog.set(PDFLib.PDFName.of("Outlines"), outlinesRef);
  doc.catalog.set(PDFLib.PDFName.of("PageMode"), PDFLib.PDFName.of("UseOutlines")); // open with the sidebar showing
}

// ---------- 4. Make smaller ----------

const GENTLE_DPI = 150;     // photos are shrunk to about this many dots per inch, as big as they're shown
const GENTLE_QUALITY = 0.75;
const STRONG_DPI = 130;     // pages are redrawn as pictures this sharp
const STRONG_QUALITY = 0.7;

// Gentle: shrink big JPG photos inside the PDF to the size they're actually shown at, and save compactly.
// `bytes` is the document saved without shrinking; whichever of the two is smaller is kept.
async function compressGently(doc, bytes) {
  setStatus("Working... making photos smaller");
  let needed;
  try {
    needed = measurePhotos(doc);
  } catch (error) {
    return bytes; // a page we couldn't read: leave the photos alone rather than risk spoiling one
  }
  let changed = false;
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFLib.PDFRawStream) || !isShrinkablePhoto(object.dict)) continue;
    const scale = needed.get(ref.toString());
    if (scale === undefined) continue; // not drawn on any page (or drawn somewhere we can't measure)
    try {
      if (await shrinkPhoto(doc, ref, object, Math.min(1, scale))) changed = true;
    } catch (error) {
      // This photo couldn't be redone; keep the original
    }
  }
  if (!changed) return bytes;
  const smaller = await doc.save({ useObjectStreams: true });
  return smaller.length < bytes.length ? smaller : bytes;
}

// Is this a plain JPG photo we can safely redo? (Anything unusual is left exactly as it is.)
function isShrinkablePhoto(dict) {
  const get = (key) => dict.lookup(PDFLib.PDFName.of(key));
  const name = (key) => (get(key) instanceof PDFLib.PDFName ? get(key).asString() : null);
  if (name("Subtype") !== "/Image") return false;
  const filter = get("Filter");
  const isJpg = filter instanceof PDFLib.PDFName ? filter.asString() === "/DCTDecode"
    : filter instanceof PDFLib.PDFArray && filter.size() === 1 && String(filter.lookup(0)) === "/DCTDecode";
  if (!isJpg) return false;
  if (get("BitsPerComponent")?.asNumber?.() !== 8) return false;
  if (get("ImageMask") || get("Mask") || get("Decode") || get("SMaskInData")) return false;
  // Colors: plain RGB or gray, or the same with a color profile. (Not CMYK or anything fancier.)
  const colors = get("ColorSpace");
  if (colors instanceof PDFLib.PDFName) return ["/DeviceRGB", "/DeviceGray"].includes(colors.asString());
  if (colors instanceof PDFLib.PDFArray && colors.size() === 2 && String(colors.lookup(0)) === "/ICCBased") {
    const profile = colors.lookup(1);
    const count = profile?.dict?.lookup(PDFLib.PDFName.of("N"));
    return count instanceof PDFLib.PDFNumber && [1, 3].includes(count.asNumber());
  }
  return false;
}

// Redo one photo smaller. Returns true if it was replaced.
async function shrinkPhoto(doc, ref, object, scale) {
  const dict = object.dict;
  const width = dict.lookup(PDFLib.PDFName.of("Width")).asNumber();
  const height = dict.lookup(PDFLib.PDFName.of("Height")).asNumber();
  const newWidth = Math.max(1, Math.round(width * scale));
  const newHeight = Math.max(1, Math.round(height * scale));

  const original = object.getContents();
  const bitmap = await createImageBitmap(new Blob([withoutTurnNote(original)], { type: "image/jpeg" }));
  // The browser must see exactly the picture the PDF describes, otherwise leave it alone
  if (bitmap.width !== width || bitmap.height !== height) {
    bitmap.close();
    return false;
  }
  const canvas = document.createElement("canvas");
  canvas.width = newWidth;
  canvas.height = newHeight;
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, newWidth, newHeight);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", GENTLE_QUALITY));
  canvas.width = canvas.height = 0; // free the memory
  if (!blob) return false;
  const jpg = new Uint8Array(await blob.arrayBuffer());
  if (jpg.length > original.length * 0.9) return false; // not worth it

  // Same picture settings as before (like its see-through mask), with the new size and colors
  const newDict = dict.clone(doc.context);
  newDict.set(PDFLib.PDFName.of("Width"), PDFLib.PDFNumber.of(newWidth));
  newDict.set(PDFLib.PDFName.of("Height"), PDFLib.PDFNumber.of(newHeight));
  newDict.set(PDFLib.PDFName.of("ColorSpace"), PDFLib.PDFName.of("DeviceRGB")); // the browser makes RGB
  newDict.set(PDFLib.PDFName.of("Filter"), PDFLib.PDFName.of("DCTDecode"));
  newDict.delete(PDFLib.PDFName.of("DecodeParms"));
  newDict.set(PDFLib.PDFName.of("Length"), PDFLib.PDFNumber.of(jpg.length));
  doc.context.assign(ref, PDFLib.PDFRawStream.of(newDict, jpg));
  return true;
}

// Phone photos can hold a hidden "turn me" note (EXIF). Browsers obey it, but PDF readers don't,
// so remove it before the browser opens the photo, or the photo could come out turned.
function withoutTurnNote(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes; // not a JPG start
  const parts = [bytes.subarray(0, 2)];
  let i = 2;
  // A JPG is a row of labeled sections; copy every one except the EXIF note, until the picture data starts
  while (i + 4 <= bytes.length && bytes[i] === 0xff && bytes[i + 1] !== 0xda) {
    const length = 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
    const isExif = bytes[i + 1] === 0xe1 && String.fromCharCode(...bytes.subarray(i + 4, i + 8)) === "Exif";
    if (!isExif) parts.push(bytes.subarray(i, i + length));
    i += length;
  }
  parts.push(bytes.subarray(i));
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}

// How much each photo can be shrunk: for every photo drawn on a page, the scale (1 = as it is) that
// still gives GENTLE_DPI where it's shown biggest. Found by reading the pages' drawing instructions.
// Returns a Map from the photo's reference ("12 0 R") to that scale.
function measurePhotos(doc) {
  const needed = new Map();
  for (const page of doc.getPages()) {
    page.node.normalize();
    const resources = page.node.Resources();
    const contents = page.node.Contents();
    const pieces = contents instanceof PDFLib.PDFArray
      ? Array.from({ length: contents.size() }, (_, i) => contents.lookup(i))
      : [contents];
    const text = pieces.filter(Boolean).map(streamText).join("\n");
    readDrawing(doc, text, resources, [1, 0, 0, 1, 0, 0], needed, 0);
  }
  return needed;
}

// The text of a stream of drawing instructions (unpacked)
function streamText(stream) {
  const bytes = stream instanceof PDFLib.PDFRawStream
    ? PDFLib.decodePDFRawStream(stream).decode()
    : stream.getUnencodedContents(); // made by pdf-lib itself
  return new TextDecoder("latin1").decode(bytes);
}

// Two "where things go" matrices combined: first `first`, then `then`
function multiply(first, then) {
  const [a, b, c, d, e, f] = first;
  const [A, B, C, D, E, F] = then;
  return [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];
}

// Read a page's drawing instructions, keeping track of the "where things go" matrix,
// and note how big each photo is drawn. Forms (reusable drawings inside the page) are read too.
const REGULAR_WORD = /[^\s()<>[\]{}/%]+/y; // a run of ordinary characters
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
function readDrawing(doc, text, resources, startMatrix, needed, depth) {
  let matrix = startMatrix;
  const saved = [];
  let operands = [];
  let i = 0;
  while (i < text.length) {
    const character = text[i];
    if (/\s/.test(character)) {
      i++;
    } else if (character === "%") { // a comment, up to the end of the line
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i++;
    } else if (character === "(") { // a piece of text: skip it, minding (brackets) and \escapes
      let level = 0;
      for (; i < text.length; i++) {
        if (text[i] === "\\") i++;
        else if (text[i] === "(") level++;
        else if (text[i] === ")" && --level === 0) break;
      }
      i++;
      operands.push(null);
    } else if (character === "<" && text[i + 1] !== "<") { // <hex text>
      i = text.indexOf(">", i) + 1 || text.length;
      operands.push(null);
    } else if ("<>[]{})".includes(character)) { // << >> [ ] and other brackets
      i += text.startsWith("<<", i) || text.startsWith(">>", i) ? 2 : 1;
      operands.push(null);
    } else if (character === "/") { // a name, like /Im1
      REGULAR_WORD.lastIndex = i + 1;
      const word = REGULAR_WORD.exec(text)?.[0] || "";
      operands.push({ name: word });
      i += 1 + word.length;
    } else {
      REGULAR_WORD.lastIndex = i;
      const word = REGULAR_WORD.exec(text)[0];
      i += word.length;
      if (NUMBER.test(word)) {
        operands.push(Number(word));
        continue;
      }
      if (word === "true" || word === "false" || word === "null") {
        operands.push(null);
        continue;
      }
      // Anything else is an instruction
      if (word === "q") {
        saved.push(matrix);
      } else if (word === "Q") {
        matrix = saved.pop() || matrix;
      } else if (word === "cm") {
        const numbers = operands.slice(-6);
        if (numbers.length === 6 && numbers.every((n) => typeof n === "number")) matrix = multiply(numbers, matrix);
      } else if (word === "Do") {
        const last = operands[operands.length - 1];
        if (last && last.name) drawXObject(doc, last.name, resources, matrix, needed, depth);
      } else if (word === "ID") {
        // A small picture written straight into the instructions: skip its data, up to "EI"
        const end = /\sEI(?=\s|$)/g;
        end.lastIndex = i;
        i = end.exec(text) ? end.lastIndex : text.length;
      }
      operands = [];
    }
  }
}

// "Do" draws a picture or a form by name; find which one, and measure it
function drawXObject(doc, name, resources, matrix, needed, depth) {
  const xobjects = resources?.lookup(PDFLib.PDFName.of("XObject"));
  if (!(xobjects instanceof PDFLib.PDFDict)) return;
  const ref = xobjects.get(PDFLib.PDFName.of(name));
  const object = doc.context.lookup(ref);
  if (!(ref instanceof PDFLib.PDFRef) || !(object instanceof PDFLib.PDFStream)) return;
  const subtype = String(object.dict.lookup(PDFLib.PDFName.of("Subtype")));
  if (subtype === "/Image") {
    const width = object.dict.lookup(PDFLib.PDFName.of("Width"))?.asNumber?.();
    const height = object.dict.lookup(PDFLib.PDFName.of("Height"))?.asNumber?.();
    if (!width || !height) return;
    // A picture fills a 1 × 1 square, which the matrix stretches to its size on the page (in points)
    const [a, b, c, d] = matrix;
    const shownWidth = Math.hypot(a, b) / 72; // in inches
    const shownHeight = Math.hypot(c, d) / 72;
    const scale = Math.max((shownWidth * GENTLE_DPI) / width, (shownHeight * GENTLE_DPI) / height);
    const key = ref.toString();
    needed.set(key, Math.max(needed.get(key) || 0, scale));
  } else if (subtype === "/Form" && depth < 10) {
    const formMatrix = object.dict.lookup(PDFLib.PDFName.of("Matrix"));
    const numbers = formMatrix instanceof PDFLib.PDFArray && formMatrix.size() === 6
      ? Array.from({ length: 6 }, (_, i) => formMatrix.lookup(i).asNumber())
      : [1, 0, 0, 1, 0, 0];
    const formResources = object.dict.lookup(PDFLib.PDFName.of("Resources"));
    readDrawing(doc, streamText(object), formResources instanceof PDFLib.PDFDict ? formResources : resources,
      multiply(numbers, matrix), needed, depth + 1);
  }
}

// Strong: draw every page as a JPG picture (with pdf.js) and make a new PDF out of the pictures
async function compressStrongly(bytes, bookmarks) {
  const pdfjs = await loadPdfJs();
  const loading = pdfjs.getDocument({
    data: bytes.slice(), // pdf.js takes the bytes away, so give it a copy
    BinaryDataFactory: HelperFiles,
    useWorkerFetch: false,
    verbosity: 0,
  });
  const pictures = await PDFLib.PDFDocument.create();
  try {
    const pdf = await loading.promise;
    for (let number = 1; number <= pdf.numPages; number++) {
      setStatus("Working... making page " + number + " of " + pdf.numPages + " smaller");
      const page = await pdf.getPage(number);
      const size = page.getViewport({ scale: 1 }); // the page as you see it, in points
      const scale = Math.min(STRONG_DPI / 72, Math.sqrt(MAX_PIXELS / (size.width * size.height)),
        MAX_SIDE / size.width, MAX_SIDE / size.height);
      const canvas = await drawPdfPage(page, page.rotate, scale);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", STRONG_QUALITY));
      canvas.width = canvas.height = 0; // free the memory straight away
      page.cleanup();
      if (!blob) throw new Error("The browser could not draw page " + number + " as a picture.");
      const image = await pictures.embedJpg(new Uint8Array(await blob.arrayBuffer()));
      const newPage = pictures.addPage([size.width, size.height]);
      newPage.drawImage(image, { x: 0, y: 0, width: size.width, height: size.height });
    }
  } finally {
    await loading.destroy();
  }
  addBookmarks(pictures, bookmarks); // the new PDF needs its bookmarks again
  return pictures.save();
}

// ---------- 5. Lock with a password ----------

// Lock the PDF with AES-256, the strongest kind PDFs have. The same password opens it and allows
// everything (printing, copying...), so whoever has the password can use it normally.
async function lockPdf(bytes, password) {
  setStatus("Working... locking the PDF");
  const doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
  const pageCount = doc.getPageCount();
  doc.encrypt({
    userPassword: password,
    ownerPassword: password,
    algorithm: "AES-256",
    permissions: { printing: "highResolution", modifying: true, copying: true, annotating: true,
      fillingForms: true, contentAccessibility: true, documentAssembly: true },
  });
  // Object streams keep everything (even bookmark names) inside the locked part of the file
  const locked = await doc.save({ useObjectStreams: true });

  // Double-check before handing it over: it must refuse to open without the password, and open with it
  let opensWithout = true;
  try {
    await PDFLib.PDFDocument.load(locked, { password: "" });
  } catch (error) {
    opensWithout = false;
  }
  const reopened = await PDFLib.PDFDocument.load(locked, { password });
  if (opensWithout || reopened.getPageCount() !== pageCount) {
    throw new Error("The PDF couldn't be locked safely, so nothing was saved. Please try again.");
  }
  return locked;
}
