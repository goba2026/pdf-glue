// The file list on the page: drawing rows, buttons, reordering, Clear all and Sort.
// (All the js/ files share one set of names; index.html loads them in order.)

// ---------- The list on the page ----------

// Which row is being dragged right now (null when none)
let draggedIndex = null;

// Move a file from one position to another (used by drag and drop)
function moveFileTo(from, to) {
  const [file] = selectedFiles.splice(from, 1); // take it out...
  selectedFiles.splice(to, 0, file);            // ...and put it in the new spot
  showList();
}

// Make a text box that belongs to a file's row. Redrawing the list wipes the page, so each
// box remembers which file and field it is, which lets us put the cursor back afterwards.
function makeTextBox(file, field, type, item) {
  const box = document.createElement("input");
  box.type = type;
  box.autocomplete = "off"; // don't let the browser save what you type
  box._file = file;
  box._field = field;
  // A draggable row would stop you selecting text inside the box
  box.addEventListener("focus", () => { item.draggable = false; });
  box.addEventListener("blur", () => { item.draggable = true; });
  return box;
}

// The extra line under a row: a warning, a password box, or the "Pages" box. Or nothing.
function buildExtraLine(file, info, item) {
  const line = document.createElement("div");
  line.className = "extra";

  if (info.state === "locked" || info.state === "wrongPassword") {
    const note = document.createElement("span");
    note.className = info.state === "wrongPassword" ? "note wrong" : "note";
    note.textContent = info.state === "wrongPassword" ? "Wrong password, try again:" : "🔒 Password-protected:";

    const box = makeTextBox(file, "password", "password", item);
    box.placeholder = "Password";
    box.value = info.typed;
    box.setAttribute("aria-label", "Password for " + file.name);
    box.addEventListener("input", () => { info.typed = box.value; });
    box.addEventListener("keydown", (event) => {
      if (event.key === "Enter") unlockFile(file);
    });

    const unlockButton = document.createElement("button");
    unlockButton.className = "small";
    unlockButton.textContent = "Unlock";
    unlockButton.addEventListener("click", () => unlockFile(file));

    line.append(note, box, unlockButton);
    return line;
  }

  if (info.state === "checking" && info.password !== "") {
    line.textContent = "Unlocking...";
    return line;
  }

  if (info.kind === "pdf" && info.state === "ok") {
    const label = document.createElement("span");
    label.className = "note";
    label.textContent = "Pages";

    const box = makeTextBox(file, "pages", "text", item);
    box.className = "pages";
    box.placeholder = "all";
    box.value = info.pageRange;
    box.setAttribute("aria-label", "Pages to use from " + file.name);
    box.setAttribute("aria-describedby", "pageRangeHelp");
    box.spellcheck = false;

    // Mark the box red while what's typed doesn't make sense for this PDF
    const check = () => {
      try {
        parsePageRange(box.value, info.pages);
        box.classList.remove("invalid");
        box.removeAttribute("aria-invalid");
        box.title = "Leave empty for all pages, or enter a range such as 1-3, 5, 8-.";
      } catch (error) {
        box.classList.add("invalid");
        box.setAttribute("aria-invalid", "true");
        box.title = error.message;
      }
    };
    box.addEventListener("input", () => { info.pageRange = box.value; check(); });
    check();

    const total = document.createElement("span");
    total.className = "note";
    total.textContent = "of " + info.pages;
    // Only show an example that fits the actual PDF.
    if (info.pages > 1) {
      const example = document.createElement("span");
      example.className = "range-example";
      example.textContent = "e.g. " + (info.pages >= 8 ? "1-3, 5, 8-" : info.pages >= 5 ? "1-3, 5" : info.pages >= 3 ? "1, 3" : "2, 1");
      total.append(example);
    }

    // Opens the page view, where you can see the pages, untick some and reorder them (js/pages.js)
    const choose = document.createElement("button");
    choose.className = "small choose-pages";
    choose.textContent = "Choose pages…";
    choose.setAttribute("aria-label", "Choose pages of " + file.name);
    choose._file = file; // so the focus can come back to this button after a redraw
    choose._field = "choosePages";
    choose.addEventListener("click", () => openPageView(file));

    // Opens the sign / fill in window (js/editor.js)
    const range = document.createElement("label");
    range.className = "page-range";
    range.append(label, box, total);
    const tools = document.createElement("div");
    tools.className = "pdf-tools";
    tools.append(choose, makeEditButton(file));
    line.append(range, tools);
    return line;
  }

  return null;
}

// The picture shown when the list is empty: two dotted outlines of pages waiting to be filled,
// and a drop of glue. It's SVG (shapes described in text), so no image file is needed.
const EMPTY_PICTURE =
  '<svg class="empty-picture" viewBox="0 0 96 64" aria-hidden="true">' +
  '<rect x="18" y="8" width="30" height="40" rx="4" transform="rotate(-8 33 28)"/>' +
  '<rect x="48" y="12" width="30" height="40" rx="4" transform="rotate(6 63 32)"/>' +
  '<path class="drop" d="M48 22c-4 5.5-6 8.5-6 11.5a6 6 0 0 0 12 0c0-3-2-6-6-11.5z"/>' +
  '</svg>';

// Redraw the visible list from selectedFiles
function showList() {
  // Redrawing wipes the page, so remember if you were typing in a box
  const active = document.activeElement;
  const keep = active && active._file
    ? { file: active._file, field: active._field, start: active.selectionStart, end: active.selectionEnd }
    : null;
  const boxes = [];

  fileList.innerHTML = "";
  document.getElementById("fileCount").textContent = String(selectedFiles.length);
  combineButton.disabled = selectedFiles.length === 0;
  sortButton.disabled = selectedFiles.length < 2; // nothing to sort with 0 or 1 files
  clearButton.disabled = selectedFiles.length === 0;

  if (selectedFiles.length === 0) {
    const hint = document.createElement("li");
    hint.className = "empty";
    // A small picture (EMPTY_PICTURE, below) above the words
    hint.innerHTML = EMPTY_PICTURE + "<span>No files yet. Add PDFs or images (JPG, PNG, WebP, GIF, BMP) to get started.</span>";
    fileList.append(hint);
  }

  // "index" is each file's position in the list: 0, 1, 2, ...
  selectedFiles.forEach((file, index) => {
    const info = fileInfo.get(file);
    const item = document.createElement("li");

    // Make the whole row draggable so you can reorder by dragging
    item.className = "draggable";
    item.dataset.state = info.state;
    item.draggable = true;
    item.addEventListener("dragstart", (event) => {
      draggedIndex = index;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", ""); // Firefox needs some data to start a drag
      item.classList.add("dragging");
    });
    item.addEventListener("dragend", () => {
      draggedIndex = null;
      showList();
    });
    item.addEventListener("dragover", (event) => {
      if (draggedIndex === null) return; // ignore anything that isn't one of our rows
      event.preventDefault();
      item.classList.add("drop-target");
    });
    item.addEventListener("dragleave", () => item.classList.remove("drop-target"));
    item.addEventListener("drop", (event) => {
      if (draggedIndex === null) return;
      event.preventDefault();
      const from = draggedIndex;
      draggedIndex = null; // the list is about to be redrawn, so forget the drag
      moveFileTo(from, index);
    });

    // Left part: grip, tiny picture (or "PDF" tag), file name
    const handle = document.createElement("span");
    handle.className = "handle";
    handle.textContent = "⠿";
    handle.title = "Drag to reorder";
    handle.setAttribute("aria-hidden", "true");

    let thumb;
    if (info.thumb) {
      thumb = document.createElement("img");
      thumb.src = info.thumb;
      thumb.alt = "";
      // Show the turn. A PDF's picture is its page 1, so that page's own turn (from the page view) counts too.
      const turn = info.kind === "pdf" ? turnForPage(info, 0) : info.rotation;
      thumb.style.transform = "rotate(" + turn + "deg)";
    } else {
      thumb = document.createElement("span");
      thumb.textContent = info.kind === "pdf" ? "PDF" : "";
    }
    thumb.classList.add("thumb");
    thumb.draggable = false; // drag the whole row, not the little picture

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = file.name;

    const text = document.createElement("div");
    text.className = "row-text"; // the file name, with its size information underneath
    const main = document.createElement("div");
    main.className = "row-main";
    main.append(handle, thumb, text);

    // Size information, shown under the name
    const size = document.createElement("span");
    size.className = "size";
    let sizeText = "";
    if (info.pages) sizeText = info.pages + (info.pages === 1 ? " page" : " pages") + " · ";
    if (info.width) sizeText = info.width + "×" + info.height + " px · ";
    sizeText += friendlySize(file.size);
    if (info.state === "unreadable") sizeText += " · Unreadable file";
    if (info.rotation) sizeText += " · turned " + info.rotation + "°";
    const turnedPages = turnedPageCount(info); // single pages turned in the page view
    if (turnedPages) sizeText += " · " + turnedPages + (turnedPages === 1 ? " page turned" : " pages turned");
    size.textContent = sizeText;

    // Right part: buttons
    const up = makeButton("↑", "Move up", () => moveFile(index, -1));
    const down = makeButton("↓", "Move down", () => moveFile(index, 1));
    const rotate = makeButton("↻", "Turn 90° clockwise", () => rotateFile(index));
    const remove = makeButton("✕", "Remove", () => removeFile(index));
    // Can't move the first file up or the last file down; can't turn a file that isn't readable
    up.disabled = index === 0;
    down.disabled = index === selectedFiles.length - 1;
    rotate.disabled = info.state !== "ok";
    const actions = document.createElement("div");
    actions.className = "row-actions";
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", "Actions for " + file.name);
    actions.append(up, down, rotate, remove);

    text.append(name, size);
    // A note when the PDF has been signed or filled in (js/edits.js), like "✍ Signed · 2 fields filled"
    if (info.kind === "pdf" && hasEdits(info.edits)) {
      const note = document.createElement("span");
      note.className = "edits-note";
      note.textContent = editsSummary(info.edits);
      text.append(note);
    }
    item.append(main, actions);

    const extra = buildExtraLine(file, info, item);
    if (extra) {
      item.append(extra);
      boxes.push(...extra.querySelectorAll("input, button"));
    }
    fileList.append(item);
  });

  // Put the cursor back where it was
  if (keep) {
    const box = boxes.find((candidate) => candidate._file === keep.file && candidate._field === keep.field);
    if (box) {
      box.focus();
      try { box.setSelectionRange(keep.start, keep.end); } catch (error) { /* some boxes don't allow it */ }
    }
  }
}

// Make a small button with a label and an action to run when clicked
function makeButton(symbol, tooltip, onClick) {
  const button = document.createElement("button");
  button.className = "small";
  button.textContent = symbol;
  button.title = tooltip;
  button.setAttribute("aria-label", tooltip); // so screen readers say more than "arrow"
  button.addEventListener("click", onClick);
  return button;
}

// Take the file out of the list
function removeFile(index) {
  const [removed] = selectedFiles.splice(index, 1); // splice(where, how many) deletes items
  const info = fileInfo.get(removed);
  fileInfo.delete(removed);
  showList();
  offerUndo([{ file: removed, info, index }], "Removed " + removed.name); // see js/undo.js
}

// Swap a file with its neighbor: direction is -1 (up) or 1 (down)
function moveFile(index, direction) {
  const other = index + direction;
  [selectedFiles[index], selectedFiles[other]] = [selectedFiles[other], selectedFiles[index]];
  showList();
}

// Turn a file a quarter-turn clockwise (0, 90, 180, 270, then back to 0)
function rotateFile(index) {
  const info = fileInfo.get(selectedFiles[index]);
  info.rotation = (info.rotation + 90) % 360;
  showList();
}

// Empty the list (this only clears the page's list; your files on disk are untouched)
clearButton.addEventListener("click", () => {
  // Remember every file, what we knew about it and where it was, so Undo can put them back
  const removed = selectedFiles.map((file, index) => ({ file, info: fileInfo.get(file), index }));
  selectedFiles = [];
  fileInfo.clear(); // forget the page counts and any passwords too (Undo keeps them for a few seconds)
  setStatus("");
  showList();
  offerUndo(removed, removed.length === 1 ? "Removed " + removed[0].file.name : "Cleared " + removed.length + " files");
});

// Sort by file name. numeric: true puts "file2" before "file10", the way people expect.
sortButton.addEventListener("click", () => {
  selectedFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  showList();
});

// Clicking the drop area (or pressing Enter or Space on it) opens the file picker
