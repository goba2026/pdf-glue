// Making the results: combining, splitting, converting, and downloading.
// (All the js/ files share one set of names; index.html loads them in order.)

// ---------- Saving results ----------

// Turn what you typed into a safe file name ending in the extension you give (".pdf", ".zip", ".jpg" or ".png")
function cleanFileName(text, extension) {
  // Remove characters that aren't allowed in file names, and any .pdf/.zip/.jpg/.png you typed yourself
  let name = text.replace(/[\\/:*?"<>|]/g, "").replace(/\.(pdf|zip|jpe?g|png)$/i, "").trim();
  if (name === "") name = "combined";
  return name + extension;
}

// Save a blob of data to the computer as a downloaded file.
// The browser keeps the whole file in memory for as long as it has a temporary address, so the address is
// taken back afterwards. Not straight away: an iPhone first asks if you want the download, and needs the
// address until you've answered.
const DOWNLOAD_ADDRESS_MS = 10 * 60 * 1000; // 10 minutes
function download(blob, fileName) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_ADDRESS_MS);
}

// "photo.jpg" -> "photo"
function baseNameOf(file) {
  return file.name.replace(/\.[^.]+$/, "") || "file";
}

// If two files would end up with the same name, add (2), (3)... so none overwrites another
function uniqueName(name, usedNames) {
  let candidate = name;
  let counter = 2;
  const dot = name.lastIndexOf(".");
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = name.slice(0, dot) + " (" + counter + ")" + name.slice(dot);
    counter++;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

// Turn any error from working on a file into a plain-English sentence
function describeProblem(file, error) {
  const info = fileInfo.get(file);
  if (error instanceof PageRangeError) return file.name + ": " + error.message;
  const why = whyFailed(error, info.password !== "");
  if (why === "locked") return file.name + " is password-protected. Type its password in the list and click Unlock.";
  if (why === "wrongPassword") return "The password for " + file.name + " is wrong.";
  return file.name + " couldn't be read. It may be damaged or not a real " + (info.kind === "image" ? "image." : "PDF.");
}

// Hand over a list of results: one file by itself, several put in a .zip.
// (handOver, in js/results.js, then downloads it or shows the preview.)
// If anything went wrong earlier, explain and stop, so you never get a result with files missing.
async function deliverResults(results, problems, doneWord) {
  if (problems.length > 0) {
    setStatus("Nothing was " + doneWord + ". " + problems.join(" "), true);
    return;
  }
  if (results.length === 1) {
    // The name shown beside Save as is also the name of a single download.
    const ending = results[0].name.slice(results[0].name.lastIndexOf("."));
    handOver(results[0].blob, cleanFileName(outputName.value, ending));
  } else {
    // A .zip only has room to write down sizes up to 4 GB and up to 65,535 files. Past that it would be broken.
    const totalSize = results.reduce((sum, result) => sum + result.blob.size, 0);
    if (totalSize > 4e9 || results.length > 65535) {
      setStatus("Nothing was " + doneWord + ". The results are too big for one .zip. Try again with fewer files or pages at a time.", true);
      return;
    }
    let zip;
    try {
      zip = await zipResults(results);
    } catch (error) {
      setStatus("Nothing was " + doneWord + ". The .zip couldn't be made, because the browser couldn't read back one of " +
        "the results. Please try again. If it keeps happening, do fewer files or pages at a time.", true);
      return;
    }
    handOver(zip, cleanFileName(outputName.value, ".zip"), { files: results });
  }
}

// Put the results in one .zip without copying them all into memory: the .zip is a list of pieces, and its
// big pieces ARE the results. In a .zip, each file is a short header followed by its contents. After the
// last file come a table of contents (one line per file, saying where it starts) and a short ending.
// fflate makes those small pieces for us, by zipping one file at a time.
async function zipResults(results) {
  const pieces = [];
  const table = [];
  let position = 0; // where the next file starts, in bytes from the beginning of the .zip
  let ending;
  for (const { name, blob } of results) {
    const bytes = new Uint8Array(await blob.arrayBuffer()); // if this fails, there's no .zip at all
    // level: 0 means "just store it"; the files are already compressed
    const single = fflate.zipSync({ [name]: bytes }, { level: 0 });
    ending = single.slice(-22); // always 22 bytes long; the number at 16 says where the table starts
    const tableStart = new DataView(ending.buffer).getUint32(16, true); // true: how a .zip writes its numbers
    const line = single.slice(tableStart, -22);
    new DataView(line.buffer).setUint32(42, position, true); // where this file starts in the big .zip
    table.push(line);
    pieces.push(single.slice(0, tableStart - bytes.length), blob); // the header, then the result itself
    position += tableStart;
  }
  // The last ending becomes the ending of the big .zip: how many files (written twice), and the table's size and place
  const numbers = new DataView(ending.buffer);
  numbers.setUint16(8, results.length, true);
  numbers.setUint16(10, results.length, true);
  numbers.setUint32(12, table.reduce((sum, line) => sum + line.length, 0), true);
  numbers.setUint32(16, position, true);
  return new Blob([...pieces, ...table, ending], { type: "application/zip" });
}

// PDFs are drawn as pictures by pdf.js, so load it first (only if there is a PDF in the list).
// Returns false, after explaining, if it couldn't load. doneWord finishes "Nothing was ...".
async function getPdfReaderReady(doneWord) {
  if (!selectedFiles.some((file) => fileInfo.get(file).kind === "pdf")) return true;
  setStatus("Getting the PDF reader ready...");
  try {
    await loadPdfJs();
    return true;
  } catch (error) {
    setStatus("Nothing was " + doneWord + ". The part that turns PDF pages into pictures couldn't load. " +
      "If you opened index.html straight from a folder, use the website or the single-file version instead.", true);
    return false;
  }
}

// ---------- The five things the main button can do ----------

// 1. Glue all the PDFs and images into one PDF
// All entry points share the busy flag and file checks, including direct calls.
function combineToPdf() { return runJob(buildCombinedPdf); }
function splitToPdfs() { return runJob(buildSeparatePdfs); }
function convertImages() { return runJob(buildPictures); }
function makeLongPicture() { return runJob(buildLongPicture); }

async function buildCombinedPdf() {
  if (!(await pdfOptionsReady())) return; // the "More options" choices (js/pdf-options.js)
  const combined = await PDFLib.PDFDocument.create(); // a new, empty PDF
  const problems = [];
  const sources = []; // where each file starts, for bookmarks
  for (const file of selectedFiles) {
    sources.push({ title: baseNameOf(file), pageIndex: combined.getPageCount() });
    // "try" means: attempt this, and if something goes wrong, jump to "catch"
    try {
      await addFileToDocument(combined, file);
    } catch (error) {
      problems.push(describeProblem(file, error));
    }
  }
  if (problems.length > 0) {
    setStatus("Nothing was combined. " + problems.join(" "), true);
    return;
  }
  const bytes = await finishPdf(combined, sources); // apply the "More options" and save
  handOver(new Blob([bytes], { type: "application/pdf" }), cleanFileName(outputName.value, ".pdf"));
  showPdfReport(); // e.g. "4.2 MB → 1.1 MB"
}

// 2. Split: make separate PDFs. Each picture becomes one PDF. Each PDF's chosen pages (its Pages box)
// are split the way "Split each PDF" says: one file per page, every few pages, or by page ranges.
async function buildSeparatePdfs() {
  const choiceProblem = checkSplitChoice();
  if (choiceProblem) {
    setStatus("Nothing was split. " + choiceProblem, true);
    return;
  }
  if (!(await pdfOptionsReady())) return; // the "More options" choices (js/pdf-options.js)
  const results = [];
  const problems = [];
  const usedNames = new Set();
  for (const file of selectedFiles) {
    const info = fileInfo.get(file);
    const baseName = baseNameOf(file);
    try {
      if (info.kind === "image") {
        const doc = await PDFLib.PDFDocument.create();
        await addFileToDocument(doc, file);
        const bytes = await finishPdf(doc);
        results.push({ name: uniqueName(baseName + ".pdf", usedNames), blob: new Blob([bytes], { type: "application/pdf" }) });
      } else {
        const pdf = await openPdf(file);
        const total = pdf.getPageCount();
        const groups = groupsForSplit(parsePageRange(info.pageRange, total), total);
        for (const group of groups) {
          const doc = await PDFLib.PDFDocument.create();
          await addPdfPages(doc, pdf, group, info.rotation, info.pageTurns);
          const bytes = await finishPdf(doc);
          const name = splitFileName(baseName, group, total);
          results.push({ name: uniqueName(name, usedNames), blob: new Blob([bytes], { type: "application/pdf" }) });
        }
      }
    } catch (error) {
      problems.push(describeProblem(file, error));
    }
  }
  await deliverResults(results, problems, "split");
  showPdfReport(); // e.g. "4.2 MB → 1.1 MB"
}

// Before splitting: does the "Split each PDF" choice make sense? Returns what's wrong, or "" if it's fine.
// (Only checked when there's a PDF in the list, because pictures don't use it.)
function checkSplitChoice() {
  if (!selectedFiles.some((file) => fileInfo.get(file).kind === "pdf")) return "";
  if (splitModeSelect.value === "every") {
    const size = Number(splitEvery.value);
    if (!Number.isInteger(size) || size < 1) {
      return "Type how many pages go in each file, as a whole number like 2.";
    }
  }
  if (splitModeSelect.value === "ranges") {
    if (splitRanges.value.trim() === "") return "Type the page ranges to split at, like 1-3, 4-10, 11-.";
    try {
      parseRanges(splitRanges.value, Infinity, "1-3, 4-10, 11-"); // is it written in a way we understand?
    } catch (error) {
      return "In the Ranges box, " + error.message;
    }
  }
  return "";
}

// Put a PDF's chosen pages (a list of positions, counting from 0) into groups: one group per file to make.
// total is how many pages the PDF has.
// Use exactly the same grouping for the name hint, the editor and the download.
// Never silently omit an entire PDF that has no pages in the requested ranges.
function groupsForSplit(chosen, total) {
  const groups = splitGroups(chosen, total);
  if (!groups.length) {
    throw new PageRangeError("None of the pages chosen in its Pages box are in the ranges you typed. " +
      "Change the ranges or the Pages box.");
  }
  return groups;
}

// The editor keeps original page numbers. This set says which ones will be used.
function includedPageIndexes(info) {
  let chosen;
  try {
    chosen = parsePageRange(info.pageRange, info.pages);
    if (outputFormat.value === "split" && splitModeSelect.value === "ranges" && !checkSplitChoice()) {
      chosen = splitGroups(chosen, info.pages).flat();
    }
  } catch (error) {
    // The main action explains an invalid range. Keep the original pages editable.
    if (!chosen) chosen = [...Array(info.pages).keys()];
  }
  return new Set(chosen);
}

function splitGroups(chosen, total) {
  if (splitModeSelect.value === "every") {
    // [0, 1, 2, 3, 4] in groups of 2 -> [0, 1], [2, 3], [4]
    const size = Number(splitEvery.value);
    if (!Number.isInteger(size) || size < 1) throw new PageRangeError("Type how many pages go in each file, as a whole number like 2.");
    const groups = [];
    for (let start = 0; start < chosen.length; start += size) groups.push(chosen.slice(start, start + size));
    return groups;
  }
  if (splitModeSelect.value === "ranges") {
    // The ranges use the original page numbers. Each one keeps the chosen pages that fall inside it,
    // in the order of the Pages box. A range with none of the chosen pages makes no file.
    let ranges;
    try {
      ranges = parseRanges(splitRanges.value, total, "1-3, 4-10, 11-");
    } catch (error) {
      throw new PageRangeError("In the Ranges box, " + error.message + " Change the ranges to fit, or split this PDF on its own.");
    }
    return ranges
      .map(({ from, to }) => chosen.filter((page) => page >= from - 1 && page <= to - 1))
      .filter((group) => group.length > 0);
  }
  return chosen.map((page) => [page]); // one file per page
}

// The name for one file of a split PDF: "report-page-5.pdf" for one page, "report-pages-1-3.pdf" for
// several. Numbers get a 0 in front when needed ("report-page-02.pdf" of 12 pages) so the files sort nicely.
function splitFileName(baseName, group, total) {
  const digits = String(total).length;
  const number = (page) => String(page + 1).padStart(digits, "0"); // +1: people count pages from 1
  if (group.length === 1) return baseName + "-page-" + number(group[0]) + ".pdf";
  // Write runs of pages in a row as "first-last": [0, 1, 2, 6] -> "1-3,7"
  const parts = [];
  let start = 0; // where the current run of pages in a row begins in the group
  for (let i = 1; i <= group.length; i++) {
    if (i < group.length && group[i] === group[i - 1] + 1) continue; // the run carries on
    parts.push(start === i - 1 ? number(group[start]) : number(group[start]) + "-" + number(group[i - 1]));
    start = i;
  }
  return baseName + "-pages-" + parts.join(",") + ".pdf";
}

// 3 and 4. Turn every picture, and every chosen PDF page, into a PNG or JPG
async function buildPictures() {
  const format = outputFormat.value; // "png" or "jpg"
  const type = format === "jpg" ? "image/jpeg" : "image/png";
  const quality = format === "jpg" ? Number(qualityRange.value) / 100 : 1;
  const results = [];
  const problems = [];
  const usedNames = new Set();

  if (!(await getPdfReaderReady("converted"))) return;

  // Count the pictures we'll make, so we can say "picture 3 of 12" while working
  let total = 0;
  for (const file of selectedFiles) {
    const info = fileInfo.get(file);
    try {
      total += info.kind === "pdf" ? parsePageRange(info.pageRange, info.pages).length : 1;
    } catch {
      total += 1; // a problem with this file will be explained at the end
    }
  }
  let done = 0;
  const nextPicture = () => {
    done++;
    setStatus("Working... picture " + Math.min(done, total) + " of " + total);
  };

  for (const file of selectedFiles) {
    const info = fileInfo.get(file);
    const baseName = baseNameOf(file);
    try {
      if (info.kind === "pdf") {
        await pdfToPictures(file, type, quality, nextPicture, (blob, index, pageCount) => {
          const digits = String(pageCount).length; // page 2 of 12 is called "02" so files sort nicely
          const name = baseName + "-page-" + String(index + 1).padStart(digits, "0") + "." + format;
          results.push({ name: uniqueName(name, usedNames), blob });
        });
      } else {
        nextPicture();
        const blob = await renderImage(file, info.rotation, type, quality, format === "jpg");
        results.push({ name: uniqueName(baseName + "." + format, usedNames), blob });
      }
    } catch (error) {
      problems.push(info.kind === "pdf"
        ? describeProblem(file, error)
        : file.name + " couldn't be converted. It may be damaged or too large.");
    }
  }
  await deliverResults(results, problems, "converted");
}

// 5. Stack every chosen PDF page and every picture, top to bottom, into one long picture.
// It works in two rounds: first measure every piece (without drawing), so we know how big the
// final picture will be; then draw the pieces onto it one at a time, freeing each one straight away.
const LONG_MAX_WIDTH = 4000; // pieces wider than this (in pixels) are made narrower

async function buildLongPicture() {
  const format = longFormatSelect.value; // "jpg" or "png"
  const type = format === "jpg" ? "image/jpeg" : "image/png";
  const quality = format === "jpg" ? Number(qualityRange.value) / 100 : 1;
  if (!(await getPdfReaderReady("made"))) return;

  // Round 1: measure. Each piece is a PDF page or a picture, with its size in pixels after turning.
  setStatus("Working... measuring the pages");
  const pieces = [];
  const problems = [];
  const dpi = Number(sharpnessSelect.value); // PDF page sharpness, in dots per inch
  for (const file of selectedFiles) {
    const info = fileInfo.get(file);
    try {
      if (info.kind === "pdf") {
        await forEachPdfJsPage(file, (page, rotation) => {
          const size = page.getViewport({ scale: dpi / 72, rotation }); // PDF sizes are in points, 72 per inch
          pieces.push({ width: size.width, height: size.height });
        });
      } else {
        const picture = await openPicture(file);
        const sideways = info.rotation === 90 || info.rotation === 270;
        pieces.push({
          width: sideways ? picture.height : picture.width,
          height: sideways ? picture.width : picture.height,
        });
        picture.close();
      }
    } catch (error) {
      problems.push(describeProblem(file, error));
    }
  }
  if (problems.length > 0) {
    setStatus("Nothing was made. " + problems.join(" "), true);
    return;
  }

  // Every piece gets the same width: the widest piece's width (but not wider than LONG_MAX_WIDTH).
  // Narrower pieces are stretched to match, keeping their shape. A small white gap goes between pieces.
  const width = Math.min(LONG_MAX_WIDTH, Math.max(...pieces.map((piece) => piece.width)));
  const gap = Math.max(4, Math.round(width / 100));
  let height = gap * (pieces.length - 1);
  for (const piece of pieces) height += piece.height * (width / piece.width);

  // Browsers can't make enormous pictures (see MAX_PIXELS in pdfs.js), so if it's too big,
  // shrink everything by the same amount until it fits
  const shrink = Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)), MAX_SIDE / height, MAX_SIDE / width);
  const finalWidth = Math.max(1, Math.floor(width * shrink));
  const finalGap = Math.floor(gap * shrink);
  let finalHeight = finalGap * (pieces.length - 1);
  for (const piece of pieces) {
    piece.drawHeight = Math.max(1, Math.floor(piece.height * (finalWidth / piece.width)));
    finalHeight += piece.drawHeight;
  }

  // Round 2: draw. Start with a white picture of the final size.
  const canvas = document.createElement("canvas");
  canvas.width = finalWidth;
  canvas.height = finalHeight;
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, finalWidth, finalHeight);
  context.imageSmoothingQuality = "high"; // smoother results when pictures are made smaller

  // Hand out the pieces in order: each call gives the next piece and how far down it goes
  let done = 0;
  let top = 0;
  const nextPiece = () => {
    const piece = pieces[done];
    piece.top = top;
    top += piece.drawHeight + finalGap;
    done++;
    setStatus("Working... picture " + done + " of " + pieces.length);
    return piece;
  };

  let blob = null;
  try {
    for (const file of selectedFiles) {
      const info = fileInfo.get(file);
      if (info.kind === "pdf") {
        await forEachPdfJsPage(file, async (page, rotation) => {
          const piece = nextPiece();
          // Draw the page exactly as wide as the final picture, then copy it into its place
          const scale = finalWidth / page.getViewport({ scale: 1, rotation }).width;
          const pageCanvas = await drawPdfPage(page, rotation, scale);
          context.drawImage(pageCanvas, 0, piece.top, finalWidth, piece.drawHeight);
          pageCanvas.width = pageCanvas.height = 0; // free the memory straight away
        });
      } else {
        const piece = nextPiece();
        const picture = await openPicture(file);
        drawTurned(context, picture, info.rotation, 0, piece.top, finalWidth, piece.drawHeight);
        picture.close();
      }
    }
    setStatus("Working... saving the picture");
    blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  } catch (error) {
    blob = null;
  } finally {
    canvas.width = canvas.height = 0; // free the memory
  }
  if (blob === null) {
    setStatus("The long picture couldn't be made. It may be too big for this browser. " +
      "Try fewer pages, or choose Normal PDF page sharpness.", true);
    return;
  }

  handOver(blob, cleanFileName(outputName.value, "." + format),
    { note: shrink < 1 ? "It was very long, so it was made smaller to fit." : "" });
}
