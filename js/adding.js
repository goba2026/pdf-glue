// Adding files: the file picker, and dropping files anywhere on the page.
// (All the js/ files share one set of names; index.html loads them in order.)

// Add files to our list (skipping anything that isn't a PDF or a picture we can read)
function addFiles(newFiles) {
  // Drops, pastes and files opened from another app can bypass disabled controls.
  if (jobRunning) {
    jobHint.textContent = "Please wait for this result, then add your files again.";
    return;
  }
  const skipped = [];
  for (const file of newFiles) {
    const kind = fileKind(file);
    if (kind === null) {
      skipped.push(file.name);
      continue;
    }
    selectedFiles.push(file);
    fileInfo.set(file, {
      kind, state: "checking", pages: null, width: null, height: null, thumb: null,
      password: "", typed: "", rotation: 0, pageRange: "", pageTurns: {},
    });
    // Keep the promise so an immediate click can wait for the real check.
    fileInfo.get(file).check = inspectFile(file);
  }
  if (skipped.length > 0) {
    setStatus("Skipped " + skipped.join(", ") + ": only PDFs and pictures (JPG, PNG, WebP, GIF, BMP) can be added. " +
      "Save " + (skipped.length === 1 ? "it" : "them") + " as one of those first, then add again.", true);
  } else if (!currentResult) {
    setStatus("");
  }
  showList();
}

dropzone.addEventListener("click", () => fileInput.click());
dropzone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    fileInput.click();
  }
});
fileInput.addEventListener("change", () => {
  addFiles(fileInput.files);
  fileInput.value = ""; // reset so choosing the same file again still works
});

// Drag and drop, on the WHOLE page (not just the dashed box).
// preventDefault stops the browser from opening a dropped file itself.

// True only when real files from your computer are being dragged.
// (Our own list rows being reordered don't count.)
function draggingFiles(event) {
  return event.dataTransfer && [...event.dataTransfer.types].includes("Files");
}

// Entering and leaving child elements also fires events, so we count them
// to know when the drag has really left the page.
let dragDepth = 0;
document.addEventListener("dragenter", (event) => {
  if (jobRunning || !draggingFiles(event)) return;
  dragDepth++;
  dropzone.classList.add("dragging");
});
document.addEventListener("dragleave", (event) => {
  if (!draggingFiles(event)) return;
  dragDepth--;
  if (dragDepth <= 0) dropzone.classList.remove("dragging");
});
document.addEventListener("dragover", (event) => {
  if (draggingFiles(event)) event.preventDefault(); // "yes, you can drop here"
});
document.addEventListener("drop", (event) => {
  if (!draggingFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  dropzone.classList.remove("dragging");
  addFiles(event.dataTransfer.files);
});

// ---------- Pasting with Ctrl+V (or ⌘V on a Mac) ----------

// Show the right keys in the drop area's hint
if (/Mac|iPhone|iPad/.test(navigator.platform)) document.getElementById("pasteKeys").textContent = "⌘V";

// Pasted screenshots have no real name (browsers call them "image.png"), so we number them
let pastedCount = 0;
const pictureExtensions = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/bmp": "bmp" };

// Give a pasted file a friendly name if it doesn't have a real one: "Pasted image 1.png", "Pasted image 2.png"...
function namePastedFile(file) {
  const hasNoRealName = file.name === "" || /^image\.\w+$/i.test(file.name);
  const extension = pictureExtensions[file.type];
  if (!hasNoRealName || !extension) return file; // a copied file keeps its own name
  pastedCount++;
  return new File([file], "Pasted image " + pastedCount + "." + extension, { type: file.type, lastModified: file.lastModified });
}

// Pasting anywhere on the page adds the copied pictures or files to the list.
// When you're typing in a box (like "Save as"), pasting works normally instead.
document.addEventListener("paste", (event) => {
  if (typingInTextBox() || !event.clipboardData) return;
  let pasted = [...event.clipboardData.files];
  if (pasted.length === 0) {
    // Some browsers only list pasted files as "items"
    pasted = [...event.clipboardData.items].filter((item) => item.kind === "file").map((item) => item.getAsFile());
  }
  pasted = pasted.filter((file) => file !== null);
  if (pasted.length === 0) return; // just text was pasted: nothing for us to do
  event.preventDefault();
  addFiles(pasted.map(namePastedFile));
});
