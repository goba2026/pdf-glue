// Making the results: combining, splitting, converting, and downloading.
// (All the js/ files share one set of names; index.html loads them in order.)

// ---------- Saving results ----------

// Turn what you typed into a safe file name ending in the extension you give (".pdf" or ".zip")
function cleanFileName(text, extension) {
  // Remove characters that aren't allowed in file names, and any .pdf/.zip you typed yourself
  let name = text.replace(/[\\/:*?"<>|]/g, "").replace(/\.(pdf|zip)$/i, "").trim();
  if (name === "") name = "combined";
  return name + extension;
}

// Save a blob of data to the computer as a downloaded file
function download(blob, fileName) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  link.click();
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

// Hand over a list of results: one file downloads by itself, several are put in a .zip.
// If anything went wrong earlier, explain and stop, so you never get a result with files missing.
async function deliverResults(results, problems, doneWord) {
  if (problems.length > 0) {
    setStatus("Nothing was " + doneWord + ". " + problems.join(" "), true);
    return;
  }
  if (results.length === 1) {
    download(results[0].blob, results[0].name);
  } else {
    // fflate wants { "file name": bytes }. level: 0 means "just store them"; the files are already compressed.
    const entries = {};
    for (const result of results) {
      entries[result.name] = new Uint8Array(await result.blob.arrayBuffer());
    }
    const zipBytes = fflate.zipSync(entries, { level: 0 });
    download(new Blob([zipBytes], { type: "application/zip" }), cleanFileName(outputName.value, ".zip"));
  }
  setStatus("Done! Your download should start.");
}

// ---------- The four things the main button can do ----------

// 1. Glue all the PDFs and images into one PDF
async function combineToPdf() {
  const combined = await PDFLib.PDFDocument.create(); // a new, empty PDF
  const problems = [];
  for (const file of selectedFiles) {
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
  const bytes = await combined.save();
  download(new Blob([bytes], { type: "application/pdf" }), cleanFileName(outputName.value, ".pdf"));
  setStatus("Done! Your download should start.");
}

// 2. Make a separate PDF for every chosen PDF page and every image
async function splitToPdfs() {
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
        const bytes = await doc.save();
        results.push({ name: uniqueName(baseName + ".pdf", usedNames), blob: new Blob([bytes], { type: "application/pdf" }) });
      } else {
        const pdf = await openPdf(file);
        const total = pdf.getPageCount();
        const digits = String(total).length; // so page 2 of 12 is called "02" and files sort nicely
        for (const index of parsePageRange(info.pageRange, total)) {
          const doc = await PDFLib.PDFDocument.create();
          await addPdfPages(doc, pdf, [index], info.rotation);
          const bytes = await doc.save();
          const name = baseName + "-page-" + String(index + 1).padStart(digits, "0") + ".pdf";
          results.push({ name: uniqueName(name, usedNames), blob: new Blob([bytes], { type: "application/pdf" }) });
        }
      }
    } catch (error) {
      problems.push(describeProblem(file, error));
    }
  }
  await deliverResults(results, problems, "split");
}

// 3 and 4. Turn every picture, and every chosen PDF page, into a PNG or JPG
async function convertImages() {
  const format = outputFormat.value; // "png" or "jpg"
  const type = format === "jpg" ? "image/jpeg" : "image/png";
  const quality = format === "jpg" ? Number(qualityRange.value) / 100 : 1;
  const results = [];
  const problems = [];
  const usedNames = new Set();

  // PDFs need pdf.js, so load it first (only if there is a PDF in the list)
  if (selectedFiles.some((file) => fileInfo.get(file).kind === "pdf")) {
    setStatus("Getting the PDF reader ready...");
    try {
      await loadPdfJs();
    } catch (error) {
      setStatus("Nothing was converted. The part that turns PDF pages into pictures couldn't load. " +
        "If you opened index.html straight from a folder, use the website or the single-file version instead.", true);
      return;
    }
  }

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
