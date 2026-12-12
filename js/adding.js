// Adding files: the file picker, and dropping files anywhere on the page.
// (All the js/ files share one set of names; index.html loads them in order.)

// Add files to our list (skipping anything that isn't a PDF, JPG or PNG)
function addFiles(newFiles) {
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
      password: "", typed: "", rotation: 0, pageRange: "",
    });
    inspectFile(file);
  }
  if (skipped.length > 0) {
    setStatus("Skipped (only PDF, JPG and PNG files work): " + skipped.join(", "), true);
  } else {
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
  if (!draggingFiles(event)) return;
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
