// The shared pieces: the page's elements, the list of files, and small helpers.
// (All the js/ files share one set of names; index.html loads them in order.)

const fileInput = document.getElementById("fileInput");
const combineButton = document.getElementById("combineButton");
const status = document.getElementById("status");
const sortButton = document.getElementById("sortButton");
const clearButton = document.getElementById("clearButton");
const outputName = document.getElementById("outputName");
const pageSizeSelect = document.getElementById("pageSizeSelect");
const outputFormat = document.getElementById("outputFormat");
const outputExtension = document.getElementById("outputExtension");
const outputHint = document.getElementById("outputHint");
const pageSizeRow = document.getElementById("pageSizeRow");
const qualityRow = document.getElementById("qualityRow");
const sharpnessRow = document.getElementById("sharpnessRow");
const sharpnessSelect = document.getElementById("sharpnessSelect");
const qualityRange = document.getElementById("qualityRange");
const longFormatRow = document.getElementById("longFormatRow");
const longFormatSelect = document.getElementById("longFormatSelect");
const qualityValue = document.getElementById("qualityValue");
const splitModeRow = document.getElementById("splitModeRow");
const splitModeSelect = document.getElementById("splitModeSelect");
const splitEveryRow = document.getElementById("splitEveryRow");
const splitEvery = document.getElementById("splitEvery");
const splitRangesRow = document.getElementById("splitRangesRow");
const splitRanges = document.getElementById("splitRanges");
const splitHint = document.getElementById("splitHint");
const dropzone = document.getElementById("dropzone");
const fileList = document.getElementById("fileList");

// Our own list of chosen files. The page's list is drawn from this.
let selectedFiles = [];
// A running job owns the list and settings until it finishes, even during a redraw.
let jobRunning = false;

// What we know about each file:
//   kind        "pdf" or "image"
//   state       "checking", "ok", "locked", "wrongPassword" or "unreadable"
//   pages       how many pages (PDFs)
//   width, height, thumb   size and a tiny picture (images)
//   password    the one we actually used; typed is what's in the password box right now
//   rotation    0, 90, 180 or 270: how far you've turned it clockwise
//   pageRange   what you typed in the "Pages" box, like "1-3, 5" (empty = all pages)
//   pageTurns   single pages you've turned in the page view (PDFs), on top of `rotation`.
//               Pages are counted from 0, so { 2: 90 } means "page 3 is turned 90° clockwise".
//               Pages that aren't turned are simply missing.
//   edits       your signatures, text boxes and form answers (PDFs; missing when there are none).
//               See js/edits.js. editedBytes keeps the PDF with them written in (see pdfBytesFor).
const fileInfo = new Map();

// How far you've turned one page of a PDF (counting pages from 0), clockwise:
// the whole file's ↻ turn plus that page's own ↻ turn from the page view.
// (The turn saved inside the PDF itself is added separately, where the page is used.)
function turnForPage(info, index) {
  const pageTurns = info.pageTurns || {};
  return ((info.rotation || 0) + (pageTurns[index] || 0)) % 360;
}

// How many single pages of a PDF have been turned in the page view
function turnedPageCount(info) {
  return Object.values(info.pageTurns || {}).filter((turn) => turn !== 0).length;
}

// Show a message under the buttons; isError makes it red
function setStatus(text, isError = false) {
  status.textContent = text;
  status.className = isError ? "error" : "";
}

// The kinds of pictures we accept. Browsers can show all of these; WebP, GIF and BMP are
// redrawn as PNG or JPG when they go into a PDF (see embedImage in js/images.js).
const PICTURE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/bmp", "image/x-ms-bmp"];

// Is this file a PDF, an image we support, or something else (null)?
function fileKind(file) {
  const name = file.name.toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (PICTURE_TYPES.includes(file.type) || /\.(jpe?g|png|webp|gif|bmp)$/.test(name)) return "image";
  return null;
}

// Is the cursor in a box you type into? (Then Ctrl+V and Ctrl+Z should do their normal thing.)
function typingInTextBox() {
  const element = document.activeElement;
  if (!element) return false;
  if (element.isContentEditable || element.tagName === "TEXTAREA") return true;
  // Sliders, checkboxes and buttons are inputs too, but you can't type in them
  return element.tagName === "INPUT" && !["range", "checkbox", "radio", "button", "file"].includes(element.type);
}

// Are we making pictures (PNG or JPG output)?
function convertsToImages() {
  return outputFormat.value === "png" || outputFormat.value === "jpg";
}


// Turn a library error into one of our states
// hadPassword is true when you typed a password (as opposed to us trying the empty one automatically)
