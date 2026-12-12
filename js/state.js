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
const dropzone = document.getElementById("dropzone");
const fileList = document.getElementById("fileList");

// Our own list of chosen files. The page's list is drawn from this.
let selectedFiles = [];

// What we know about each file:
//   kind        "pdf" or "image"
//   state       "checking", "ok", "locked", "wrongPassword" or "unreadable"
//   pages       how many pages (PDFs)
//   width, height, thumb   size and a tiny picture (images)
//   password    the one we actually used; typed is what's in the password box right now
//   rotation    0, 90, 180 or 270: how far you've turned it clockwise
//   pageRange   what you typed in the "Pages" box, like "1-3, 5" (empty = all pages)
const fileInfo = new Map();

// Show a message under the buttons; isError makes it red
function setStatus(text, isError = false) {
  status.textContent = text;
  status.className = isError ? "error" : "";
}

// Is this file a PDF, an image we support, or something else (null)?
function fileKind(file) {
  const name = file.name.toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (file.type === "image/jpeg" || file.type === "image/png" || /\.(jpe?g|png)$/.test(name)) return "image";
  return null;
}

// Are we making pictures (PNG or JPG output)?
function convertsToImages() {
  return outputFormat.value === "png" || outputFormat.value === "jpg";
}


// Turn a library error into one of our states
// hadPassword is true when you typed a password (as opposed to us trying the empty one automatically)
