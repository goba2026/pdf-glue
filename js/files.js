// Checking each file when it's added: reading PDFs, passwords, thumbnails, page ranges.
// (All the js/ files share one set of names; index.html loads them in order.)

function whyFailed(error, hadPassword) {
  const message = String(error.message);
  // With the empty password, the library says "NEEDS PASSWORD" when the file really does need one
  if (message.includes("NEEDS PASSWORD")) return "locked";
  // pdf.js (used for PDF -> picture) reports passwords its own way: code 2 means "wrong password"
  if (error.name === "PasswordException") return error.code === 2 ? "wrongPassword" : "locked";
  if (message.includes("Password incorrect")) return hadPassword ? "wrongPassword" : "locked";
  if (message.includes("encrypted")) return hadPassword ? "wrongPassword" : "locked";
  return "unreadable";
}

// Draw a tiny copy of a picture (at most 44 pixels across) and return it as text the page can show
function makeThumbnail(picture) {
  const scale = 44 / Math.max(picture.width, picture.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

// Look inside a file: can we open it, and how big is it?
async function inspectFile(file) {
  const info = fileInfo.get(file);
  try {
    if (info.kind === "image") {
      // Asking the browser to decode the image proves it's a real picture and gives its size
      const picture = await createImageBitmap(file);
      info.width = picture.width;
      info.height = picture.height;
      info.thumb = makeThumbnail(picture);
      picture.close();
      info.state = "ok";
    } else {
      const pdf = await openPdf(file);
      info.pages = pdf.getPageCount();
      info.state = "ok";
      queuePdfThumbnail(file); // draw a small picture of page 1 next (see js/pages.js)
    }
  } catch (error) {
    info.state = whyFailed(error, info.password !== "");
  }
  showList();
}

// Called when you click Unlock (or press Enter) in a locked row
function unlockFile(file) {
  if (jobRunning) return;
  const info = fileInfo.get(file);
  info.password = info.typed;
  info.state = "checking";
  info.check = inspectFile(file);
  showList();
}

// ---------- Page ranges ("1-3, 5") ----------

// A special kind of error, for when the "Pages" box has something we can't understand
class PageRangeError extends Error {}

// Read text like "1-3, 5, 8-" as a list of ranges: [{ from: 1, to: 3, text: "1-3" }, ...].
// Pages are counted from 1 here, like people do. "8-" goes to the last page (`total`).
// Anything that doesn't make sense, or doesn't fit a PDF with `total` pages, is refused with a
// PageRangeError that says why. (Pass Infinity as the total to only check how it's written.)
// `example` is shown in the message when a piece can't be read.
function parseRanges(text, total, example = "1-3, 5") {
  const ranges = [];
  for (const part of text.split(",")) {
    const piece = part.trim();
    if (piece === "") continue; // ignore stray commas
    let from, to;
    let match;
    if ((match = /^(\d+)$/.exec(piece))) {
      from = to = Number(match[1]);                                   // "5"
    } else if ((match = /^(\d+)\s*-\s*(\d*)$/.exec(piece))) {
      from = Number(match[1]);                                        // "2-4" or "8-" (to the end)
      to = match[2] === "" ? total : Number(match[2]);
    } else {
      throw new PageRangeError('"' + piece + '" isn\'t a page or range. Try something like ' + example + ".");
    }
    if (from < 1 || from > to) {
      throw new PageRangeError('"' + piece + '" isn\'t a page or range. Try something like ' + example + ".");
    }
    if (to > total) {
      throw new PageRangeError('"' + piece + '" doesn\'t fit this PDF, which has ' + total + (total === 1 ? " page." : " pages."));
    }
    ranges.push({ from, to, text: piece });
  }
  return ranges;
}

// Turn text like "1-3, 5, 8-" into a list of page positions, counting from 0 (0 is the first page).
// An empty box means every page. Pages come out in the order you typed them.
function parsePageRange(text, total) {
  if (text.trim() === "") return [...Array(total).keys()];

  const indexes = [];
  for (const { from, to } of parseRanges(text, total)) {
    for (let page = from; page <= to; page++) indexes.push(page - 1);
  }
  if (indexes.length === 0) throw new PageRangeError("No pages are selected.");
  return indexes;
}
